import { Router, type NextFunction, type RequestHandler, type Response } from "express";
import { createPredictionSchema } from "@krikbuzz/shared";
import type { AuthenticatedRequest } from "../auth/routes.js";
import { verifyAuthToken } from "../auth/jwt.js";
import {
  PredictionConflictError,
  PredictionMatchNotFoundError,
  type LeaderboardEntry,
  type PredictionStore,
} from "./service.js";

function extractParam(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0] ?? "" : raw ?? "";
}

const LEADERBOARD_CACHE_TTL_MS = 10_000;

interface CachedLeaderboard {
  entries: LeaderboardEntry[];
  expiresAt: number;
}

const leaderboardCache = new Map<string, CachedLeaderboard>();

export function invalidateLeaderboardCache(matchId?: string): void {
  if (matchId) {
    leaderboardCache.delete(matchId);
  } else {
    leaderboardCache.clear();
  }
}

export function createPredictionsRouter(deps: {
  store: PredictionStore;
  requireAuth: RequestHandler;
  jwtSecret: string;
}): Router {
  const router = Router();
  const { store, requireAuth, jwtSecret } = deps;

  router.post(
    "/:id/predictions",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const matchId = extractParam(req.params.id);
        const parsed = createPredictionSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: "Invalid prediction payload",
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const prediction = await store.createWithShareLock({
          matchId,
          userId: req.user!.id,
          innings: parsed.data.innings,
          over: parsed.data.over,
          bucket: parsed.data.bucket,
        });

        res.status(201).json({ prediction });
      } catch (err) {
        if (err instanceof PredictionMatchNotFoundError) {
          res.status(404).json({ error: err.message });
          return;
        }
        if (err instanceof PredictionConflictError) {
          res.status(409).json({ error: err.message });
          return;
        }
        next(err);
      }
    },
  );

  router.get(
    "/:id/predictions/me",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const matchId = extractParam(req.params.id);
        const items = await store.listByUser(matchId, req.user!.id);
        res.status(200).json({ predictions: items });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/leaderboard",
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const matchId = extractParam(req.params.id);

        if (store.matchExists) {
          const exists = await store.matchExists(matchId);
          if (!exists) {
            res.status(404).json({ error: `Match "${matchId}" not found` });
            return;
          }
        }

        let viewerUserId: string | undefined;
        const header = req.headers.authorization;
        if (header && header.startsWith("Bearer ")) {
          try {
            viewerUserId = verifyAuthToken(
              header.slice("Bearer ".length).trim(),
              jwtSecret,
            ).id;
          } catch {
            // Optional auth on leaderboard: ignore invalid token.
          }
        }

        // Short-TTL leaderboard cache for anonymous reads; invalidated on settlement.
        const now = Date.now();
        if (!viewerUserId) {
          const cached = leaderboardCache.get(matchId);
          if (cached && cached.expiresAt > now) {
            res.status(200).json({
              leaderboard: cached.entries,
              viewerRank: null,
            });
            return;
          }
        }

        const { entries, viewerRank } = await store.getLeaderboard(
          matchId,
          viewerUserId,
        );
        leaderboardCache.set(matchId, {
          entries,
          expiresAt: now + LEADERBOARD_CACHE_TTL_MS,
        });

        res.status(200).json({
          leaderboard: entries,
          viewerRank,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
