import { Router, type NextFunction, type RequestHandler, type Response } from "express";
import { z } from "zod";
import type { AuthenticatedRequest } from "../auth/routes.js";
import {
  sendTestPushNotification,
  type PushSender,
  type PushSubscriptionStore,
} from "./service.js";

const EXACT_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
]);

const PUSH_HOST_SUFFIXES = [
  ".push.apple.com",
  ".notify.windows.com",
  ".push.services.mozilla.com",
];

export function isAllowedPushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (EXACT_PUSH_HOSTS.has(host)) return true;
    return PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

const subscribeBodySchema = z.object({
  matchId: z.string().trim().min(1).max(64).default("demo"),
  subscription: z.object({
    endpoint: z
      .string()
      .url()
      .max(2048)
      .refine(isAllowedPushEndpoint, {
        message: "Push endpoint must use HTTPS on a recognized Web Push service host.",
      }),
    keys: z.object({
      p256dh: z.string().min(1).max(512),
      auth: z.string().min(1).max(256),
    }),
  }),
});

const unsubscribeBodySchema = z.object({
  endpoint: z.string().url().max(2048),
});

export function createPushRouter(deps: {
  store: PushSubscriptionStore;
  sender: PushSender;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const { store, sender, requireAuth } = deps;

  router.get("/vapid-public-key", (_req, res: Response) => {
    res.status(200).json({
      enabled: sender.enabled,
      publicKey: sender.publicKey,
    });
  });

  router.get(
    "/status",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const matchId =
          typeof req.query.matchId === "string" && req.query.matchId.trim()
            ? req.query.matchId.trim()
            : "demo";
        const endpoint =
          typeof req.query.endpoint === "string" && req.query.endpoint.trim()
            ? req.query.endpoint.trim()
            : undefined;

        let subscribed = false;
        if (store.isSubscribed) {
          subscribed = await store.isSubscribed(req.user!.id, matchId, endpoint);
        } else {
          const items = await store.listByMatch(matchId);
          subscribed = items.some(
            (s) =>
              s.userId === req.user!.id &&
              (!endpoint || s.endpoint === endpoint),
          );
        }

        res.status(200).json({ subscribed, matchId });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/subscribe",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = subscribeBodySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: "Invalid push subscription payload",
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        if (store.matchExists) {
          const exists = await store.matchExists(parsed.data.matchId);
          if (!exists) {
            res
              .status(404)
              .json({ error: `Match "${parsed.data.matchId}" not found` });
            return;
          }
        }

        const saved = await store.upsert({
          userId: req.user!.id,
          matchId: parsed.data.matchId,
          endpoint: parsed.data.subscription.endpoint,
          p256dh: parsed.data.subscription.keys.p256dh,
          auth: parsed.data.subscription.keys.auth,
        });

        // Instant test push on subscribe (gracefully no-ops if VAPID unset).
        const testPushSent = await sendTestPushNotification(
          sender,
          store,
          saved,
        );

        res.status(201).json({
          subscribed: true,
          testPushSent,
          pushEnabled: sender.enabled,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    "/subscribe",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = unsubscribeBodySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: "Invalid unsubscribe payload",
          });
          return;
        }

        const removed = await store.deleteByEndpoint(
          parsed.data.endpoint,
          req.user!.id,
        );
        res.status(200).json({ unsubscribed: removed });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
