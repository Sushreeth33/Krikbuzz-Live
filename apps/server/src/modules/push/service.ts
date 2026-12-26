import * as webpush from "web-push";
import { and, eq } from "drizzle-orm";
import type { BallRecord } from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { pushSubscriptions } from "../../db/schema.js";

// Short dedupe/throttle guard so multiple wickets in a 5-over demo all notify without duplicates.
export const PUSH_THROTTLE_MS = 5_000;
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
  upsert(input: {
    userId: string;
    matchId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord>;
  deleteByEndpoint(endpoint: string, userId?: string): Promise<boolean>;
  listByMatch(matchId: string): Promise<PushSubscriptionRecord[]>;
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
): Promise<boolean> {
  if (!sender.enabled) return false;
  const payload = JSON.stringify({
    title: "Krikbuzz Live Alerts Enabled",
    body: `You'll receive wicket alerts for match "${sub.matchId}".`,
    tag: `krikbuzz-wicket-${sub.matchId}`,
    url: `/?matchId=${encodeURIComponent(sub.matchId)}`,
  });

  try {
    await sender.send(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      },
      payload,
    );
    return true;
  } catch (err) {
    const status = getHttpStatusCode(err);
    if (status === 404 || status === 410) {
      await store.deleteByEndpoint(sub.endpoint);
    }
    return false;
  }
}

/**
 * Wicket push broadcaster with per-ball deduplication (`matchId:seq`),
 * short 5s per-subscription guard, consistent notification tag, and
 * automatic 404/410 endpoint cleanup.
 */
export async function broadcastWicketPush(params: {
  ball: BallRecord;
  scoreLabel: string;
  sender: PushSender;
  store: PushSubscriptionStore;
  now?: Date;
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
  const subs = await store.listByMatch(ball.matchId);
  const dismissed = ball.playerOut ?? ball.striker;
  const how = ball.wicketType ? ball.wicketType.replace(/_/g, " ") : "out";

  const payload = JSON.stringify({
    title: `WICKET! ${scoreLabel}`,
    body: `${dismissed} is ${how} off ${ball.bowler}.`,
    tag: `krikbuzz-wicket-${ball.matchId}`,
    url: `/?matchId=${encodeURIComponent(ball.matchId)}`,
  });

  let sent = 0;
  let throttled = 0;
  let deleted = 0;

  for (const sub of subs) {
    if (
      sub.lastSentAt &&
      now.getTime() - sub.lastSentAt.getTime() < PUSH_THROTTLE_MS
    ) {
      throttled += 1;
      continue;
    }

    try {
      await sender.send(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payload,
      );
      await store.markSent(sub.id, now);
      sent += 1;
    } catch (err) {
      const status = getHttpStatusCode(err);
      if (status === 404 || status === 410) {
        await store.deleteByEndpoint(sub.endpoint);
        deleted += 1;
      } else {
        console.warn(
          "[web-push] send failed:",
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  return { sent, throttled, deleted };
}
