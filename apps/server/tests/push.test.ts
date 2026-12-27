import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { BallRecord } from "@krikbuzz/shared";
import { createApp } from "../src/index.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { createPushRouter } from "../src/modules/push/routes.js";
import {
  broadcastWicketPush,
  clearSentWicketPushKeys,
  type PushSender,
  type PushSubscriptionRecord,
  type PushSubscriptionStore,
} from "../src/modules/push/service.js";

const JWT_SECRET = "push-test-secret-0123456789abcdef";

function createInMemoryPushStore() {
  const byEndpoint = new Map<string, PushSubscriptionRecord>();
  const store: PushSubscriptionStore = {
    async upsert(input) {
      const existing = byEndpoint.get(input.endpoint);
      const record: PushSubscriptionRecord = {
        id: existing?.id ?? crypto.randomUUID(),
        userId: input.userId,
        matchId: input.matchId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        lastSentAt: existing?.lastSentAt ?? null,
      };
      byEndpoint.set(input.endpoint, record);
      return record;
    },
    async deleteByEndpoint(endpoint, userId) {
      const existing = byEndpoint.get(endpoint);
      if (!existing) return false;
      if (userId && existing.userId !== userId) return false;
      byEndpoint.delete(endpoint);
      return true;
    },
    async listByMatch(matchId) {
      return Array.from(byEndpoint.values()).filter(
        (r) => r.matchId === matchId,
      );
    },
    async markSent(id, sentAt) {
      for (const rec of byEndpoint.values()) {
        if (rec.id === id) rec.lastSentAt = sentAt;
      }
    },
  };
  return { byEndpoint, store };
}

function makeWicketBall(seq = 5): BallRecord {
  return {
    matchId: "demo",
    cycle: 1,
    seq,
    innings: 1,
    overNumber: 1,
    ballInOver: 5,
    isLegal: true,
    runsBat: 0,
    extras: 0,
    extraType: null,
    isWicket: true,
    wicketType: "bowled",
    playerOut: "Rohit Verma",
    striker: "Rohit Verma",
    nonStriker: "Ishaan Nair",
    bowler: "Bhuvneshwar Das",
    commentary: "WICKET!",
    commentarySource: "template",
    createdAt: new Date().toISOString(),
  };
}

describe("Milestone 6: Wicket Web Push Routes & Throttling", () => {
  it("exposes VAPID public key, subscribes with instant test push, and unsubscribes", async () => {
    const { store, byEndpoint } = createInMemoryPushStore();
    const sender: PushSender = {
      enabled: true,
      publicKey: "TEST_VAPID_PUBLIC_KEY",
      send: vi.fn(async () => {}),
    };
    const { requireAuth } = createAuthMiddleware(JWT_SECRET);

    const app = createApp({
      pushRouter: createPushRouter({ store, sender, requireAuth }),
    });

    const keyRes = await request(app).get("/api/push/vapid-public-key");
    expect(keyRes.status).toBe(200);
    expect(keyRes.body).toEqual({
      enabled: true,
      publicKey: "TEST_VAPID_PUBLIC_KEY",
    });

    const unauth = await request(app).post("/api/push/subscribe").send({});
    expect(unauth.status).toBe(401);

    const token = signAuthToken(
      {
        id: crypto.randomUUID(),
        email: "push@example.com",
        name: "Push Fan",
        role: "fan",
      },
      JWT_SECRET,
      "1h",
    );

    const endpoint = "https://fcm.googleapis.com/fcm/send/sub-123";
    const subRes = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({
        matchId: "demo",
        subscription: {
          endpoint,
          keys: { p256dh: "p256dh-key", auth: "auth-key" },
        },
      });
    expect(subRes.status).toBe(201);
    expect(subRes.body.subscribed).toBe(true);
    expect(subRes.body.testPushSent).toBe(true);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(byEndpoint.size).toBe(1);

    const delRes = await request(app)
      .delete("/api/push/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({ endpoint });
    expect(delRes.status).toBe(200);
    expect(delRes.body.unsubscribed).toBe(true);
    expect(byEndpoint.size).toBe(0);
  });

  it("deduplicates identical matchId:seq, sends consecutive wickets 2.5s apart, and auto-deletes 404/410 endpoints", async () => {
    clearSentWicketPushKeys();
    const { store, byEndpoint } = createInMemoryPushStore();
    await store.upsert({
      userId: crypto.randomUUID(),
      matchId: "demo",
      endpoint: "https://push.example.com/live",
      p256dh: "k1",
      auth: "a1",
    });
    await store.upsert({
      userId: crypto.randomUUID(),
      matchId: "demo",
      endpoint: "https://push.example.com/expired",
      p256dh: "k2",
      auth: "a2",
    });

    const sender: PushSender = {
      enabled: true,
      publicKey: "PUB",
      send: vi.fn(async (sub) => {
        if (sub.endpoint.endsWith("/expired")) {
          const err = new Error("Gone") as Error & { statusCode: number };
          err.statusCode = 410;
          throw err;
        }
      }),
    };

    const t0 = new Date("2026-12-22T10:00:00Z");
    const first = await broadcastWicketPush({
      ball: makeWicketBall(5),
      scoreLabel: "24/1 (0.5)",
      sender,
      store,
      now: t0,
    });
    expect(first).toEqual({ sent: 1, throttled: 0, deleted: 1 });
    expect(byEndpoint.has("https://push.example.com/expired")).toBe(false);

    // Duplicate same matchId:seq -> deduplicated
    const dup = await broadcastWicketPush({
      ball: makeWicketBall(5),
      scoreLabel: "24/1 (0.5)",
      sender,
      store,
      now: new Date(t0.getTime() + 1_000),
    });
    expect(dup).toEqual({ sent: 0, throttled: 1, deleted: 0 });

    // Consecutive wicket just 2.5s later (different seq) -> SENT immediately!
    const t1 = new Date(t0.getTime() + 2_500);
    const second = await broadcastWicketPush({
      ball: makeWicketBall(6),
      scoreLabel: "24/2 (1.0)",
      sender,
      store,
      now: t1,
    });
    expect(second).toEqual({ sent: 1, throttled: 0, deleted: 0 });

    // Third wicket -> also SENT!
    const t2 = new Date(t0.getTime() + 5_000);
    const third = await broadcastWicketPush({
      ball: makeWicketBall(10),
      scoreLabel: "32/3 (1.4)",
      sender,
      store,
      now: t2,
    });
    expect(third).toEqual({ sent: 1, throttled: 0, deleted: 0 });
  });
});
