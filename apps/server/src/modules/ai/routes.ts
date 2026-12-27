import { Router, type NextFunction, type Response } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { BallRecord, ExtraType, MatchRecord } from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { balls, matches } from "../../db/schema.js";
import { mapBallRow } from "../engine/simulator.js";
import {
  answerMatchQuestion,
  type AskIntentCache,
} from "./ask.js";
import type { GeminiClient } from "./gemini.js";
import type { InningsSummaryStore } from "./summary.js";

const askRequestSchema = z.object({
  question: z.string().trim().min(1).max(300),
});

function extractParam(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0] ?? "" : raw ?? "";
}

export interface AskDataProvider {
  getMatchAndInningsBalls(matchId: string): Promise<{
    match: MatchRecord;
    inningsBalls: BallRecord[];
    cycleBalls?: BallRecord[];
  } | null>;
}

export function createPgAskDataProvider(db: AppDatabase): AskDataProvider {
  return {
    async getMatchAndInningsBalls(matchId: string) {
      const [row] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      if (!row) return null;

      const ballRows = await db
        .select()
        .from(balls)
        .where(
          and(
            eq(balls.matchId, matchId),
            eq(balls.cycle, row.cycle),
          ),
        )
        .orderBy(asc(balls.seq));

      const match: MatchRecord = {
        id: row.id,
        teamA: row.teamA,
        teamB: row.teamB,
        status: row.status === "completed" ? "completed" : "live",
        cycle: row.cycle,
        currentInnings: row.currentInnings === 2 ? 2 : 1,
        currentOver: row.currentOver,
        currentLegalBall: row.currentLegalBall,
        latestSeq: row.latestSeq,
        maxOvers: row.maxOvers,
        target: row.target,
        openCycle: row.openCycle,
        openInnings: row.openInnings === 2 ? 2 : 1,
        openOver: row.openOver,
      };

      const cycleBalls: BallRecord[] = ballRows.map((b) =>
        mapBallRow({
          ...b,
          extraType: (b.extraType as ExtraType | null) ?? null,
        }),
      );
      const inningsBalls = cycleBalls.filter(
        (b) => b.innings === match.currentInnings,
      );

      return { match, inningsBalls, cycleBalls };
    },
  };
}

function createSimpleRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const pruneTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, fresh);
      }
    }
  }, Math.max(windowMs, 60_000));
  pruneTimer.unref();

  return (key: string): boolean => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

export function createAiRouter(deps: {
  askDataProvider: AskDataProvider;
  summaryStore: InningsSummaryStore;
  gemini: GeminiClient;
  intentCache?: AskIntentCache;
}): Router {
  const router = Router();
  const checkAskLimit = createSimpleRateLimiter(20, 60_000);

  router.post("/:id/ask", async (req, res: Response, next: NextFunction) => {
    try {
      const matchId = extractParam(req.params.id);
      const parsed = askRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: "Invalid question payload",
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const rateKey = req.ip ?? "unknown";
      if (!checkAskLimit(rateKey)) {
        res.status(429).json({
          error: "Too many questions. Please wait a moment.",
        });
        return;
      }

      const data = await deps.askDataProvider.getMatchAndInningsBalls(matchId);
      if (!data) {
        res.status(404).json({ error: `Match "${matchId}" not found` });
        return;
      }

      const result = await answerMatchQuestion({
        question: parsed.data.question,
        match: data.match,
        inningsBalls: data.inningsBalls,
        cycleBalls: data.cycleBalls,
        gemini: deps.gemini,
        intentCache: deps.intentCache,
      });

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get(
    "/:id/summaries",
    async (req, res: Response, next: NextFunction) => {
      try {
        const matchId = extractParam(req.params.id);
        const data = await deps.askDataProvider.getMatchAndInningsBalls(matchId);
        if (!data) {
          res.status(404).json({ error: `Match "${matchId}" not found` });
          return;
        }
        const summaries = await deps.summaryStore.listForCycle(
          matchId,
          data.match.cycle,
        );
        res.status(200).json({ summaries });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
