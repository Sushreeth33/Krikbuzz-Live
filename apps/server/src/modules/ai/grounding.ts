import type { Redis } from "ioredis";
import type { BallRecord, Scorecard } from "@krikbuzz/shared";

export const CLUSTER_WS_CLIENTS_HASH = "ws:clients";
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
  hset(key: string, field: string, value: string): Promise<unknown>;
  hdel(key: string, ...fields: string[]): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
}

function encodeViewerEntry(count: number, nowMs: number): string {
  return `${Math.max(0, Math.floor(count))}:${Math.floor(nowMs)}`;
}

function decodeViewerEntry(raw: string): { count: number; updatedAtMs: number } | null {
  const [countRaw, tsRaw] = raw.split(":");
  const count = Number(countRaw);
  const updatedAtMs = Number(tsRaw);
  if (!Number.isFinite(count) || count < 0 || !Number.isFinite(updatedAtMs)) {
    return null;
  }
  return { count: Math.floor(count), updatedAtMs };
}

export async function publishLocalViewerCount(
  redis: ClusterCountRedisLike | null,
  instanceId: string,
  localCount: number,
  nowMs = Date.now(),
): Promise<void> {
  if (!redis || redis.status !== "ready") return;
  try {
    await redis.hset(
      CLUSTER_WS_CLIENTS_HASH,
      instanceId,
      encodeViewerEntry(localCount, nowMs),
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
    await redis.hdel(CLUSTER_WS_CLIENTS_HASH, instanceId);
  } catch {
    // Non-fatal cleanup on shutdown.
  }
}

/**
 * Sums active entries in the single `ws:clients` Redis hash across all running
 * server instances (no blocking `KEYS *`), ignoring and lazily pruning dead
 * instances whose heartbeat is older than `ttlSeconds`.
 * Falls back to `localCount` if Redis is unavailable.
 */
export async function getClusterViewerCount(
  redis: ClusterCountRedisLike | null,
  localCount: number,
  options?: { nowMs?: number; ttlSeconds?: number },
): Promise<number> {
  if (!redis || redis.status !== "ready") {
    return localCount;
  }
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = (options?.ttlSeconds ?? CLUSTER_WS_CLIENTS_TTL_SECONDS) * 1_000;
  try {
    const entries = await redis.hgetall(CLUSTER_WS_CLIENTS_HASH);
    const staleFields: string[] = [];
    let total = 0;

    for (const [instanceId, raw] of Object.entries(entries)) {
      const parsed = decodeViewerEntry(raw);
      if (!parsed || nowMs - parsed.updatedAtMs > ttlMs) {
        staleFields.push(instanceId);
        continue;
      }
      total += parsed.count;
    }

    if (staleFields.length > 0) {
      void redis.hdel(CLUSTER_WS_CLIENTS_HASH, ...staleFields).catch(() => {});
    }

    return Math.max(total, localCount);
  } catch {
    return localCount;
  }
}

export function asClusterCountRedis(redis: Redis): ClusterCountRedisLike {
  return redis;
}
