import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { BallRecord, WsCommentaryUpdateEvent } from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { balls, commentaryCache } from "../../db/schema.js";
import type { GeminiClient } from "./gemini.js";

const commentaryLineSchema = z.object({
  line: z.string().trim().min(5).max(280),
});

export interface CommentaryStore {
  getCachedLine(inputHash: string): Promise<string | null>;
  saveCachedLine(inputHash: string, line: string): Promise<void>;
  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: "ai" | "template",
  ): Promise<void>;
}

export function createPgCommentaryStore(db: AppDatabase): CommentaryStore {
  return {
    async getCachedLine(inputHash: string): Promise<string | null> {
      const [row] = await db
        .select({ line: commentaryCache.line })
        .from(commentaryCache)
        .where(eq(commentaryCache.inputHash, inputHash))
        .limit(1);
      return row?.line ?? null;
    },

    async saveCachedLine(inputHash: string, line: string): Promise<void> {
      await db
        .insert(commentaryCache)
        .values({ inputHash, line })
        .onConflictDoNothing({ target: commentaryCache.inputHash });
    },

    async updateBallCommentary(
      matchId: string,
      seq: number,
      commentary: string,
      source: "ai" | "template",
    ): Promise<void> {
      await db
        .update(balls)
        .set({ commentary, commentarySource: source })
        .where(and(eq(balls.matchId, matchId), eq(balls.seq, seq)));
    },
  };
}

export function computeBallInputHash(ball: BallRecord): string {
  const canonical = JSON.stringify({
    innings: ball.innings,
    overNumber: ball.overNumber,
    ballInOver: ball.ballInOver,
    isLegal: ball.isLegal,
    runsBat: ball.runsBat,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    playerOut: ball.playerOut,
    striker: ball.striker,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export interface CommentaryEnhancerDeps {
  store: CommentaryStore;
  gemini: GeminiClient;
  publishEvent: (
    matchId: string,
    event: WsCommentaryUpdateEvent,
  ) => Promise<void> | void;
}

/**
 * Enhances a single ball's commentary asynchronously using `commentary_cache`
 * and Gemini 3.5 Flash-Lite (with one retry on transient failure).
 * Always called fire-and-forget AFTER the template ball is committed and broadcast.
 */
export async function upgradeBallCommentary(
  ball: BallRecord,
  deps: CommentaryEnhancerDeps,
): Promise<{ updated: boolean; source: "cache" | "ai" | "skipped" }> {
  const inputHash = computeBallInputHash(ball);

  // 1. Check commentary cache first (saves LLM calls across repeated match scripts).
  const cached = await deps.store.getCachedLine(inputHash);
  if (cached) {
    await deps.store.updateBallCommentary(ball.matchId, ball.seq, cached, "ai");
    await deps.publishEvent(ball.matchId, {
      type: "commentary_update",
      ballSeq: ball.seq,
      commentary: cached,
      commentarySource: "ai",
    });
    return { updated: true, source: "cache" };
  }

  // 2. Skip live call gracefully if GEMINI_API_KEY is not configured.
  if (!deps.gemini.isConfigured) {
    return { updated: false, source: "skipped" };
  }

  const prompt = JSON.stringify({
    over: `${ball.overNumber - 1}.${ball.ballInOver}`,
    bowler: ball.bowler,
    striker: ball.striker,
    nonStriker: ball.nonStriker,
    runsBat: ball.runsBat,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    playerOut: ball.playerOut,
  });

  // Retry once on transient failure.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await deps.gemini.generateJson({
      timeoutMs: 4_000,
      systemInstruction:
        "You are a concise, energetic T20 cricket commentator. Write ONE vivid sentence strictly describing the given delivery JSON. Do not invent match totals or external stats. Respond ONLY with JSON: {\"line\": \"...\"}.",
      prompt: `Describe this delivery:\n${prompt}`,
    });

    if (res.safetyBlocked || !res.ok || !res.text) {
      if (attempt === 0 && !res.safetyBlocked) {
        continue;
      }
      return { updated: false, source: "skipped" };
    }

    try {
      const parsed = commentaryLineSchema.safeParse(JSON.parse(res.text));
      if (!parsed.success) {
        continue;
      }
      const line = parsed.data.line;
      await deps.store.saveCachedLine(inputHash, line);
      await deps.store.updateBallCommentary(ball.matchId, ball.seq, line, "ai");
      await deps.publishEvent(ball.matchId, {
        type: "commentary_update",
        ballSeq: ball.seq,
        commentary: line,
        commentarySource: "ai",
      });
      return { updated: true, source: "ai" };
    } catch {
      // Retry once on malformed JSON.
    }
  }

  return { updated: false, source: "skipped" };
}
