import { Router, type NextFunction, type RequestHandler, type Response } from "express";
import {
  chatMessageRequestSchema,
  type WsChatEvent,
} from "@krikbuzz/shared";
import type { GeminiClient } from "../ai/gemini.js";
import type { AuthenticatedRequest } from "../auth/routes.js";
import { moderateChatMessage } from "./moderation.js";
import type { ChatRateLimiter } from "./rateLimit.js";
import type { ChatStore } from "./store.js";

function extractParam(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0] ?? "" : raw ?? "";
}

export interface ChatRouterDeps {
  store: ChatStore;
  rateLimiter: ChatRateLimiter;
  fallbackRateLimiter?: ChatRateLimiter;
  gemini: GeminiClient;
  requireAuth: RequestHandler;
  publishEvent: (matchId: string, event: WsChatEvent) => Promise<void> | void;
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();
  const {
    store,
    rateLimiter,
    fallbackRateLimiter,
    gemini,
    requireAuth,
    publishEvent,
  } = deps;

  router.get("/:id/chat", async (req, res: Response, next: NextFunction) => {
    try {
      const matchId = extractParam(req.params.id);
      if (store.matchExists) {
        const exists = await store.matchExists(matchId);
        if (!exists) {
          res.status(404).json({ error: `Match "${matchId}" not found` });
          return;
        }
      }
      const messages = await store.listRecent(matchId, 50);
      res.status(200).json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:id/chat",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const matchId = extractParam(req.params.id);
        const user = req.user!;

        if (store.matchExists) {
          const exists = await store.matchExists(matchId);
          if (!exists) {
            res.status(404).json({ error: `Match "${matchId}" not found` });
            return;
          }
        }

        const parsed = chatMessageRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: "Invalid chat message",
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        // Atomic sliding-window rate limit (5 msgs / 10s).
        let rl;
        try {
          rl = await rateLimiter.check(user.id);
        } catch (err) {
          if (!fallbackRateLimiter) throw err;
          console.warn(
            "[chat-rl] Redis rate limiter unavailable, using fallback:",
            err instanceof Error ? err.message : err,
          );
          rl = await fallbackRateLimiter.check(user.id);
        }

        if (!rl.allowed) {
          res.setHeader("Retry-After", String(Math.max(1, rl.retryAfterSeconds)));
          res.status(429).json({
            error: "Rate limit exceeded: max 5 messages every 10 seconds.",
            retryAfterSeconds: Math.max(1, rl.retryAfterSeconds),
          });
          return;
        }

        // 2-tier moderation (Tier 1 EN+Hinglish regex, Tier 2 Gemini safety check).
        const moderation = await moderateChatMessage(parsed.data.text, gemini);
        if (!moderation.allowed) {
          res.status(422).json({
            error: moderation.reason ?? "Message blocked by moderation.",
            tier: moderation.tier,
          });
          return;
        }

        const saved = await store.insertMessage({
          matchId,
          userId: user.id,
          userName: user.name,
          text: parsed.data.text,
        });

        // Auxiliary UI event: strictly NO top-level `seq`.
        const wsEvent: WsChatEvent = {
          type: "chat",
          message: saved,
        };
        await publishEvent(matchId, wsEvent);

        res.status(201).json({ message: saved });
      } catch (err) {
        const code =
          typeof err === "object" && err !== null
            ? (err as { code?: string; cause?: { code?: string } }).code ??
              (err as { cause?: { code?: string } }).cause?.code
            : undefined;
        if (code === "23503") {
          const matchId = extractParam(req.params.id);
          res.status(404).json({ error: `Match "${matchId}" not found` });
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
