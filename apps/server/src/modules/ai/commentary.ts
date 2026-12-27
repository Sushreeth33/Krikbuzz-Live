import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  localizePlayerName,
  type BallRecord,
  type CommentaryTranslations,
  type WsCommentaryUpdateEvent,
} from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { balls, commentaryCache } from "../../db/schema.js";
import type { GeminiClient } from "./gemini.js";
import { buildBallAllowedNumbers, verifyGeneratedNumbers } from "./grounding.js";

const commentaryLineSchema = z.object({
  line: z.string().trim().min(5).max(280),
});

const multilingualCommentarySchema = z.object({
  en: z.string().trim().min(5).max(280),
  hi: z.string().trim().min(5).max(320).optional(),
  te: z.string().trim().min(5).max(320).optional(),
});

export interface CommentaryStore {
  getCachedLine(inputHash: string): Promise<string | null>;
  saveCachedLine(inputHash: string, line: string): Promise<void>;
  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: "ai" | "template",
    translations?: CommentaryTranslations,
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
      translations?: CommentaryTranslations,
    ): Promise<void> {
      await db
        .update(balls)
        .set({
          commentary,
          commentarySource: source,
          ...(translations ? { translations } : {}),
        })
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

function decodeCachedCommentary(raw: string): {
  en: string;
  translations?: CommentaryTranslations;
} {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = multilingualCommentarySchema.safeParse(JSON.parse(trimmed));
      if (parsed.success) {
        const hi = parsed.data.hi?.trim();
        const te = parsed.data.te?.trim();
        const translations =
          hi || te ? { ...(hi ? { hi } : {}), ...(te ? { te } : {}) } : undefined;
        return { en: parsed.data.en, translations };
      }
    } catch {
      // Fall through to treating cached value as legacy plain-text English.
    }
  }
  return { en: raw };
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
  // Supports both legacy plain-text English rows and JSON `{ en, hi, te }` bundles.
  const cachedRaw = await deps.store.getCachedLine(inputHash);
  if (cachedRaw) {
    const cached = decodeCachedCommentary(cachedRaw);
    await deps.store.updateBallCommentary(
      ball.matchId,
      ball.seq,
      cached.en,
      "ai",
      cached.translations,
    );
    await deps.publishEvent(ball.matchId, {
      type: "commentary_update",
      ballSeq: ball.seq,
      commentary: cached.en,
      commentarySource: "ai",
      ...(cached.translations ? { commentaryTranslations: cached.translations } : {}),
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

  const isKeyDelivery =
    ball.isWicket || ball.runsBat === 4 || ball.runsBat === 6;

  const localizedNames = {
    bowler: {
      en: ball.bowler,
      hi: localizePlayerName(ball.bowler, "hi"),
      te: localizePlayerName(ball.bowler, "te"),
    },
    striker: {
      en: ball.striker,
      hi: localizePlayerName(ball.striker, "hi"),
      te: localizePlayerName(ball.striker, "te"),
    },
    ...(ball.playerOut
      ? {
          playerOut: {
            en: ball.playerOut,
            hi: localizePlayerName(ball.playerOut, "hi"),
            te: localizePlayerName(ball.playerOut, "te"),
          },
        }
      : {}),
  };

  // Retry once on transient failure.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await deps.gemini.generateJson({
      timeoutMs: 8_000,
      systemInstruction: isKeyDelivery
        ? 'You are a concise, energetic T20 cricket commentator. Describe the given delivery JSON in ONE vivid sentence in English, Hindi (Devanagari), and Telugu (Telugu script). Use the provided localizedNames for bowler, striker, and playerOut so each language stays 100% in-script. Do not invent match totals or external stats. Respond ONLY with JSON: {"en": "...", "hi": "...", "te": "..."}.'
        : 'You are a concise, energetic T20 cricket commentator. Write ONE vivid sentence strictly describing the given delivery JSON. Do not invent match totals or external stats. Respond ONLY with JSON: {"line": "..."}.',
      prompt: isKeyDelivery
        ? `Describe this delivery:\n${JSON.stringify({ ...JSON.parse(prompt), localizedNames })}`
        : `Describe this delivery:\n${prompt}`,
    });

    if (res.safetyBlocked || !res.ok || !res.text) {
      if (attempt === 0 && !res.safetyBlocked) {
        continue;
      }
      return { updated: false, source: "skipped" };
    }

    try {
      const rawJson = JSON.parse(res.text);
      let englishLine: string | null = null;
      let translations: CommentaryTranslations | undefined;

      const multi = multilingualCommentarySchema.safeParse(rawJson);
      if (multi.success) {
        englishLine = multi.data.en;
        const hi = multi.data.hi?.trim();
        const te = multi.data.te?.trim();
        if (hi || te) {
          translations = {
            ...(hi ? { hi } : {}),
            ...(te ? { te } : {}),
          };
        }
      } else {
        const single = commentaryLineSchema.safeParse(rawJson);
        if (single.success) {
          englishLine = single.data.line;
        }
      }

      if (!englishLine) {
        continue;
      }

      const allowedNums = buildBallAllowedNumbers(ball);
      const enCheck = verifyGeneratedNumbers(englishLine, allowedNums);
      if (!enCheck.valid) {
        console.warn(
          `[ai-commentary] discarding ungrounded LLM line for seq=${ball.seq} (ungrounded: ${enCheck.ungrounded.join(", ")})`,
        );
        return { updated: false, source: "skipped" };
      }
      if (translations) {
        if (
          translations.hi &&
          !verifyGeneratedNumbers(translations.hi, allowedNums).valid
        ) {
          console.warn(
            `[ai-commentary] dropping ungrounded HI translation for seq=${ball.seq}`,
          );
          delete translations.hi;
        }
        if (
          translations.te &&
          !verifyGeneratedNumbers(translations.te, allowedNums).valid
        ) {
          console.warn(
            `[ai-commentary] dropping ungrounded TE translation for seq=${ball.seq}`,
          );
          delete translations.te;
        }
        if (!translations.hi && !translations.te) {
          translations = undefined;
        }
      }

      const cacheValue = translations
        ? JSON.stringify({ en: englishLine, ...translations })
        : englishLine;
      await deps.store.saveCachedLine(inputHash, cacheValue);
      await deps.store.updateBallCommentary(
        ball.matchId,
        ball.seq,
        englishLine,
        "ai",
        translations,
      );
      await deps.publishEvent(ball.matchId, {
        type: "commentary_update",
        ballSeq: ball.seq,
        commentary: englishLine,
        commentarySource: "ai",
        ...(translations ? { commentaryTranslations: translations } : {}),
      });
      return { updated: true, source: "ai" };
    } catch {
      // Retry once on malformed JSON.
    }
  }

  return { updated: false, source: "skipped" };
}
