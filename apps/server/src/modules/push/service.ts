import * as webpush from "web-push";
import { and, eq } from "drizzle-orm";
import type { BallRecord } from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { matches, pushSubscriptions } from "../../db/schema.js";

// Chunk size for parallel Web Push delivery via Promise.allSettled.
export const PUSH_BATCH_SIZE = 25;
export const TEST_PUSH_TIMEOUT_MS = 3_000;

// Per-ball deduplication (`matchId:seq`) — NO time throttle so consecutive
// wickets bowled 2.5s apart in rapid T5 overs all notify subscribers.
const sentBallKeys = new Set<string>();
const MAX_SENT_BALL_KEYS = 500;

export function clearSentWicketPushKeys(): void {
  sentBallKeys.clear();
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  matchId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  lastSentAt: Date | null;
}

export interface PushSubscriptionStore {
  matchExists?(matchId: string): Promise<boolean>;
  upsert(input: {
    userId: string;
    matchId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord>;
  deleteByEndpoint(endpoint: string, userId?: string): Promise<boolean>;
  listByMatch(matchId: string): Promise<PushSubscriptionRecord[]>;
  isSubscribed?(
    userId: string,
    matchId: string,
    endpoint?: string,
  ): Promise<boolean>;
  markSent(id: string, sentAt: Date): Promise<void>;
}

export function createPgPushSubscriptionStore(
  db: AppDatabase,
): PushSubscriptionStore {
  const mapRow = (
    row: typeof pushSubscriptions.$inferSelect,
  ): PushSubscriptionRecord => ({
    id: row.id,
    userId: row.userId,
    matchId: row.matchId,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    lastSentAt: row.lastSentAt,
  });

  return {
    async matchExists(matchId) {
      const [row] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      return Boolean(row);
    },

    async upsert(input) {
      const [row] = await db
        .insert(pushSubscriptions)
        .values({
          userId: input.userId,
          matchId: input.matchId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
        })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            userId: input.userId,
            matchId: input.matchId,
            p256dh: input.p256dh,
            auth: input.auth,
          },
        })
        .returning();

      if (!row) {
        throw new Error("Failed to upsert push subscription");
      }
      return mapRow(row);
    },

    async deleteByEndpoint(endpoint, userId) {
      const condition = userId
        ? and(
            eq(pushSubscriptions.endpoint, endpoint),
            eq(pushSubscriptions.userId, userId),
          )
        : eq(pushSubscriptions.endpoint, endpoint);
      const deleted = await db
        .delete(pushSubscriptions)
        .where(condition)
        .returning({ id: pushSubscriptions.id });
      return deleted.length > 0;
    },

    async listByMatch(matchId) {
      const rows = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.matchId, matchId));
      return rows.map(mapRow);
    },

    async isSubscribed(userId, matchId, endpoint) {
      const condition = endpoint
        ? and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.matchId, matchId),
            eq(pushSubscriptions.endpoint, endpoint),
          )
        : and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.matchId, matchId),
          );
      const rows = await db
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(condition)
        .limit(1);
      return rows.length > 0;
    },

    async markSent(id, sentAt) {
      await db
        .update(pushSubscriptions)
        .set({ lastSentAt: sentAt })
        .where(eq(pushSubscriptions.id, id));
    },
  };
}

export interface PushSender {
  readonly enabled: boolean;
  readonly publicKey: string | null;
  send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ): Promise<void>;
}

export function createWebPushSender(options: {
  publicKey?: string;
  privateKey?: string;
  subject?: string;
}): PushSender {
  const publicKey = options.publicKey?.trim() || null;
  const privateKey = options.privateKey?.trim() || null;
  const subject = options.subject?.trim() || "mailto:admin@krikbuzz.local";
  const enabled = Boolean(publicKey && privateKey);

  if (enabled && publicKey && privateKey) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  }

  return {
    enabled,
    publicKey,
    async send(subscription, payload) {
      if (!enabled) return;
      await webpush.sendNotification(subscription, payload, {
        TTL: 60,
        timeout: TEST_PUSH_TIMEOUT_MS,
      });
    },
  };
}

function getHttpStatusCode(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const code = (err as { statusCode?: number }).statusCode;
  return typeof code === "number" ? code : null;
}

export async function sendTestPushNotification(
  sender: PushSender,
  store: PushSubscriptionStore,
  sub: PushSubscriptionRecord,
  timeoutMs = TEST_PUSH_TIMEOUT_MS,
): Promise<boolean> {
  if (!sender.enabled) return false;
  const payload = JSON.stringify({
    title: "Krikbuzz Live Alerts Enabled",
    body: `You'll receive wicket alerts for match "${sub.matchId}".`,
    tag: `krikbuzz-wicket-${sub.matchId}`,
    icon: "/icon-192.png",
    badge: "/badge-96.png",
    url: `/?matchId=${encodeURIComponent(sub.matchId)}`,
  });

  let timer: NodeJS.Timeout | undefined;
  try {
    const sendPromise = sender.send(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      },
      payload,
    );
    // Attach a no-op handler so a late rejection after timeout never crashes Node.
    sendPromise.catch(() => {});

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Test push timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
    });

    await Promise.race([sendPromise, timeoutPromise]);
    return true;
  } catch (err) {
    const status = getHttpStatusCode(err);
    console.warn(
      `[web-push] test push failed (match=${sub.matchId}${status ? `, status=${status}` : ""}):`,
      err instanceof Error ? err.message : err,
    );
    if (status === 404 || status === 410) {
      await store.deleteByEndpoint(sub.endpoint);
    }
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Wicket push broadcaster:
 * - Relies strictly on per-ball `matchId:seq` deduplication (no time throttle,
 *   so consecutive wickets 2.5s apart both dispatch).
 * - Sends in parallel chunks of 25 via `Promise.allSettled`, isolating failures.
 * - Auto-deletes stale `404`/`410` subscriptions.
 */
export async function broadcastWicketPush(params: {
  ball: BallRecord;
  scoreLabel: string;
  sender: PushSender;
  store: PushSubscriptionStore;
  now?: Date;
  batchSize?: number;
}): Promise<{ sent: number; throttled: number; deleted: number }> {
  const { ball, scoreLabel, sender, store } = params;
  if (!sender.enabled || !ball.isWicket) {
    return { sent: 0, throttled: 0, deleted: 0 };
  }

  const dedupeKey = `${ball.matchId}:${ball.seq}`;
  if (sentBallKeys.has(dedupeKey)) {
    return { sent: 0, throttled: 1, deleted: 0 };
  }
  sentBallKeys.add(dedupeKey);
  if (sentBallKeys.size > MAX_SENT_BALL_KEYS) {
    const first = sentBallKeys.values().next().value;
    if (first !== undefined) sentBallKeys.delete(first);
  }

  const now = params.now ?? new Date();
  const batchSize = Math.max(1, params.batchSize ?? PUSH_BATCH_SIZE);
  const subs = await store.listByMatch(ball.matchId);
  const dismissed = ball.playerOut ?? ball.striker;
  const how = ball.wicketType ? ball.wicketType.replace(/_/g, " ") : "out";

  const payload = JSON.stringify({
    title: `WICKET! ${scoreLabel}`,
    body: `${dismissed} is ${how} off ${ball.bowler}.`,
    tag: `krikbuzz-wicket-${ball.matchId}-${ball.seq}`,
    icon: "/icon-192.png",
    badge: "/badge-96.png",
    url: `/?matchId=${encodeURIComponent(ball.matchId)}`,
  });

  let sent = 0;
  let deleted = 0;

  for (let i = 0; i < subs.length; i += batchSize) {
    const chunk = subs.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      chunk.map(async (sub) => {
        try {
          await sender.send(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
          );
          await store.markSent(sub.id, now);
          return "sent" as const;
        } catch (err) {
          const status = getHttpStatusCode(err);
          if (status === 404 || status === 410) {
            await store.deleteByEndpoint(sub.endpoint);
            return "deleted" as const;
          }
          console.warn(
            "[web-push] send failed:",
            err instanceof Error ? err.message : err,
          );
          return "failed" as const;
        }
      }),
    );

    for (const outcome of settled) {
      if (outcome.status === "fulfilled") {
        if (outcome.value === "sent") sent += 1;
        else if (outcome.value === "deleted") deleted += 1;
      }
    }
  }

  return { sent, throttled: 0, deleted };
}
