import type { Redis } from "ioredis";
import type { BallRecord, Scorecard } from "@krikbuzz/shared";

export const CLUSTER_WS_CLIENTS_PREFIX = "ws:clients:";
export const CLUSTER_WS_CLIENTS_TTL_SECONDS = 15;

export interface GroundingVerificationResult {
  valid: boolean;
  ungrounded: string[];
}

/**
 * Extracts numeric tokens (scores like `142/6`, decimals like `3.4`, integers like `99`)
 * from generated prose. Normalizes simple numeric forms so `56` matches `"56"`.
 */
export function extractNumericTokens(text: string): string[] {
  const tokens: string[] = [];
  const matches = text.match(/\b\d+(?:\.\d+)?(?:\/\d+)?\b/g);
  if (!matches) return tokens;

  for (const raw of matches) {
    if (raw.includes("/")) {
      const [left, right] = raw.split("/");
      if (left !== undefined) tokens.push(left);
      if (right !== undefined) tokens.push(right);
    } else {
      tokens.push(raw);
    }
  }
  return tokens;
}

function addNumberAndString(set: Set<string>, value: unknown): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    set.add(String(value));
    set.add(String(Math.trunc(value)));
    set.add(value.toFixed(1));
    set.add(value.toFixed(2));
    // Also strip trailing zeros (e.g., "10.00" -> "10")
    set.add(String(Number(value.toFixed(2))));
    return;
  }
  if (typeof value === "string") {
    for (const tok of extractNumericTokens(value)) {
      set.add(tok);
      const asNum = Number(tok);
      if (Number.isFinite(asNum)) {
        set.add(String(asNum));
      }
    }
  }
}

function collectNumbersRecursively(set: Set<string>, value: unknown): void {
  if (value === null || value === undefined) return;
  if (typeof value === "number" || typeof value === "string") {
    addNumberAndString(set, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectNumbersRecursively(set, item);
    }
    return;
  }
  if (typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectNumbersRecursively(set, v);
    }
  }
}

/**
 * Verifies every numeric token in LLM-generated commentary or summary text
 * appears in the allowed facts set built from verified match data.
 */
export function verifyGeneratedNumbers(
  text: string,
  allowedFacts: ReadonlySet<string>,
): GroundingVerificationResult {
  const found = extractNumericTokens(text);
  const ungrounded: string[] = [];

  for (const tok of found) {
    const asNum = Number(tok);
    const normalized = Number.isFinite(asNum) ? String(asNum) : tok;
    if (!allowedFacts.has(tok) && !allowedFacts.has(normalized)) {
      ungrounded.push(tok);
    }
  }

  return {
    valid: ungrounded.length === 0,
    ungrounded,
  };
}

export function buildBallAllowedNumbers(ball: BallRecord): Set<string> {
  const allowed = new Set<string>();
  const totalRunsOnBall = ball.runsBat + ball.extras;

  addNumberAndString(allowed, ball.innings);
  addNumberAndString(allowed, ball.overNumber);
  addNumberAndString(allowed, Math.max(0, ball.overNumber - 1));
  addNumberAndString(allowed, ball.ballInOver);
  addNumberAndString(allowed, ball.runsBat);
  addNumberAndString(allowed, ball.extras);
  addNumberAndString(allowed, totalRunsOnBall);
  addNumberAndString(allowed, `${Math.max(0, ball.overNumber - 1)}.${ball.ballInOver}`);
  // Common cricket format descriptor numbers ("T20", "1st", "2nd")
  allowed.add("0");
  allowed.add("1");
  allowed.add("2");
  allowed.add("20");
  if (ball.runsBat === 4 || ball.extras === 4) allowed.add("4");
  if (ball.runsBat === 6 || ball.extras === 6) allowed.add("6");

  return allowed;
}

export function buildSummaryAllowedNumbers(
  facts: Record<string, unknown>,
  scorecard: Scorecard,
): Set<string> {
  const allowed = new Set<string>();
  collectNumbersRecursively(allowed, facts);
  addNumberAndString(allowed, scorecard.totalRuns);
  addNumberAndString(allowed, scorecard.wickets);
  addNumberAndString(allowed, scorecard.overs);
  addNumberAndString(allowed, scorecard.legalBalls);
  addNumberAndString(allowed, scorecard.runRate);
  addNumberAndString(allowed, scorecard.fours);
  addNumberAndString(allowed, scorecard.sixes);
  addNumberAndString(allowed, scorecard.extrasTotal);
  addNumberAndString(allowed, scorecard.maxOvers);
  if (scorecard.target !== null) {
    addNumberAndString(allowed, scorecard.target);
  }
  // Structural cricket numbers ("1st", "2nd", "3rd", "T20", "4s", "6s")
  allowed.add("0");
  allowed.add("1");
  allowed.add("2");
  allowed.add("3");
  allowed.add("4");
  allowed.add("6");
  allowed.add("20");
  return allowed;
}

export interface ClusterCountRedisLike {
  status: string;
  set(key: string, value: string, mode: "EX", ttlSeconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  keys(pattern: string): Promise<string[]>;
  mget(...keys: string[]): Promise<Array<string | null>>;
}

export async function publishLocalViewerCount(
  redis: ClusterCountRedisLike | null,
  instanceId: string,
  localCount: number,
  ttlSeconds = CLUSTER_WS_CLIENTS_TTL_SECONDS,
): Promise<void> {
  if (!redis || redis.status !== "ready") return;
  try {
    await redis.set(
      `${CLUSTER_WS_CLIENTS_PREFIX}${instanceId}`,
      String(Math.max(0, Math.floor(localCount))),
      "EX",
      ttlSeconds,
    );
  } catch {
    // Non-fatal: cluster count falls back to local count if Redis drops.
  }
}

export async function removeLocalViewerCount(
  redis: ClusterCountRedisLike | null,
  instanceId: string,
): Promise<void> {
  if (!redis || redis.status !== "ready") return;
  try {
    await redis.del(`${CLUSTER_WS_CLIENTS_PREFIX}${instanceId}`);
  } catch {
    // Non-fatal cleanup on shutdown.
  }
}

/**
 * Sums active `ws:clients:*` keys across all running server instances in Redis
 * so standby-only viewers still receive AI commentary upgrades.
 * Falls back to `localCount` if Redis is unavailable.
 */
export async function getClusterViewerCount(
  redis: ClusterCountRedisLike | null,
  localCount: number,
): Promise<number> {
  if (!redis || redis.status !== "ready") {
    return localCount;
  }
  try {
    const keys = await redis.keys(`${CLUSTER_WS_CLIENTS_PREFIX}*`);
    if (keys.length === 0) {
      return localCount;
    }
    const values = await redis.mget(...keys);
    let total = 0;
    for (const raw of values) {
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) {
        total += Math.floor(n);
      }
    }
    return Math.max(total, localCount);
  } catch {
    return localCount;
  }
}

export function asClusterCountRedis(redis: Redis): ClusterCountRedisLike {
  return redis;
}
