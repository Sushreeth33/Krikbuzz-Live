import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { parseEnv } from "../src/env.js";
import { createApp } from "../src/index.js";
import { createAuthMiddleware, createAuthRouter } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import {
  moderateChatMessage,
  runTier1Moderation,
} from "../src/modules/chat/moderation.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";
import {
  createPushRouter,
  isAllowedPushEndpoint,
} from "../src/modules/push/routes.js";
import { isNextDeliveryFreeHit } from "../src/modules/engine/simulator.js";
import { createPredictionsRouter } from "../src/modules/predictions/routes.js";
import { WS_MAX_REPLAY_GAP, WsHub } from "../src/ws/hub.js";
import type { BallRecord } from "@krikbuzz/shared";

const makeBall = (seq: number): BallRecord => ({
  matchId: "demo",
  cycle: 1,
  seq,
  innings: 1,
  overNumber: Math.floor((seq - 1) / 6) + 1,
  ballInOver: ((seq - 1) % 6) + 1,
  isLegal: true,
  runsBat: 1,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "Rohit Verma",
  nonStriker: "Ishaan Nair",
  bowler: "Bhuvneshwar Das",
  commentary: "Single.",
  commentarySource: "template",
  createdAt: new Date().toISOString(),
});

describe("Batch 4: Moderation, Auth/Push SSRF, Free-Hit, WS Reset & Leaderboard 404", () => {
  it("eliminates false positives on normal phrases while blocking English, Hindi, Devanagari, and Telugu abuse", async () => {
    // Must ALL pass (no cross-word space stripping false positives)
    for (const okText of [
      "what a grand innings",
      "we need a grand inning",
      "big and up we go",
      "Brandish the bat!",
      "what a knock, bc this is mad",
    ]) {
      expect(runTier1Moderation(okText).allowed, okText).toBe(true);
    }

    // Must ALL be blocked
    for (const badText of [
      "teri maa ki",
      "chutya",
      "gaandu",
      "gandu",
      "randi",
      "sala kutta",
      "stupid idiot go die",
      "go die",
      "f*ck",
      "fvck",
      "phuck",
      "sh1t",
      "mc",
      "m c",
      "चूतिया",
      "lanjakodaka",
      "erripuka",
      "pooka",
      "dengu",
      "modda",
      "kojja",
      "లంజకొడక",
      "ఎర్రిపూక",
      "దెంగు",
      "కొజ్జా",
    ]) {
      expect(runTier1Moderation(badText).allowed, badText).toBe(false);
    }

    // Tier 2 uses single model attempt (maxModels: 1), isolates timeout cooldown,
    // and fails closed on high-risk borderline tokens when Gemini times out.
    const generateJson = vi.fn(async () => ({
      ok: false,
      text: null,
      safetyBlocked: false,
      reason: "timeout",
    }));
    const gemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
      generateJson,
    };

    const borderline = await moderateChatMessage(
      "someone should murder the umpire",
      gemini,
    );
    expect(borderline.allowed).toBe(false);
    expect(generateJson).toHaveBeenCalledWith(
      expect.objectContaining({
        maxModels: 1,
        timeoutMs: 1_500,
        skipCooldownOnTimeout: true,
      }),
    );
  });

  it("rejects placeholder and short JWT_SECRET values in production", () => {
    for (const badSecret of [
      "change-me-to-a-long-random-secret-in-production",
      "my-placeholder-secret-1234567890",
      "short-secret-12345",
      "this-is-a-dev-secret-value-123456",
    ]) {
      expect(
        () =>
          parseEnv({
            NODE_ENV: "production",
            JWT_SECRET: badSecret,
            DATABASE_URL: "postgresql://u:p@localhost:5432/db",
            REDIS_URL: "redis://localhost:6379",
          }),
        badSecret,
      ).toThrow(/JWT_SECRET/);
    }
  });

  it("validates signup body before counting against the signup rate limit", async () => {
    const store = {
      findByEmail: async () => null,
      createUser: async (input: {
        email: string;
        passwordHash: string;
        name: string;
        role: "fan" | "admin";
      }) => ({
        id: "u-1",
        email: input.email,
        passwordHash: input.passwordHash,
        name: input.name,
        role: input.role,
        createdAt: new Date(),
      }),
    };
    const app = createApp({
      authRouter: createAuthRouter(store, {
        jwtSecret: "batch4-signup-rl-secret-987654321",
        jwtExpiresIn: "1h",
        signupRateLimitMax: 1,
        signupRateLimitWindowMs: 60_000,
      }),
    });

    // Invalid body (400) must NOT burn quota
    const bad1 = await request(app).post("/api/auth/signup").send({ email: "bad" });
    expect(bad1.status).toBe(400);
    const bad2 = await request(app).post("/api/auth/signup").send({ email: "bad" });
    expect(bad2.status).toBe(400);

    // First valid signup succeeds (201)
    const ok = await request(app).post("/api/auth/signup").send({
      email: "valid@example.com",
      password: "password123",
      name: "Valid User",
    });
    expect(ok.status).toBe(201);

    // Second valid signup hits limit (429)
    const limited = await request(app).post("/api/auth/signup").send({
      email: "valid2@example.com",
      password: "password123",
      name: "Valid User 2",
    });
    expect(limited.status).toBe(429);
  });

  it("enforces HTTPS Web Push endpoint allowlist to prevent SSRF", async () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/Q123")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=abc")).toBe(true);

    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/hook")).toBe(false);

    const secret = "batch4-push-ssrf-secret-123456789";
    const { requireAuth } = createAuthMiddleware(secret);
    const fanToken = signAuthToken(
      { id: "u-1", email: "f@example.com", name: "Fan", role: "fan" },
      secret,
      "1h",
    );
    const app = createApp({
      pushRouter: createPushRouter({
        store: {
          upsert: vi.fn(),
          deleteByEndpoint: vi.fn(),
          listByMatch: vi.fn(),
          markSent: vi.fn(),
        },
        sender: { enabled: false, publicKey: null, send: vi.fn() },
        requireAuth,
      }),
    });

    const res = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({
        matchId: "demo",
        subscription: {
          endpoint: "https://evil.example.com/ssrf",
          keys: { p256dh: "abc", auth: "def" },
        },
      });
    expect(res.status).toBe(400);
  });

  it("tracks free-hit state across sequential wides/no-balls until a legal delivery", () => {
    expect(isNextDeliveryFreeHit([])).toBe(false);
    expect(
      isNextDeliveryFreeHit([{ extraType: "noball", isLegal: false }]),
    ).toBe(true);
    expect(
      isNextDeliveryFreeHit([
        { extraType: "noball", isLegal: false },
        { extraType: "wide", isLegal: false },
      ]),
    ).toBe(true);
    expect(
      isNextDeliveryFreeHit([
        { extraType: "noball", isLegal: false },
        { extraType: "wide", isLegal: false },
        { extraType: null, isLegal: true },
      ]),
    ).toBe(false);
  });

  it("sends ONLY match_reset (no ring frame dump) when replay gap exceeds WS_MAX_REPLAY_GAP", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const total = WS_MAX_REPLAY_GAP + 50;
    const ringTail = Array.from({ length: 10 }, (_, i) =>
      makeBall(total - 9 + i),
    );

    const hub = new WsHub({
      instanceId: "app-1",
      ringSize: 10,
      historyStore: {
        matchExists: async () => true,
        listMatchIds: async () => ["demo"],
        getLatestSeq: async () => total,
        getLatestBalls: async () => ringTail,
        getBallsRange: async () => [],
        getBallsPage: async () => [],
      },
    });
    await hub.warmUp(["demo"]);

    const fakeWs = {
      readyState: 1,
      bufferedAmount: 0,
      on: vi.fn(),
      close: vi.fn(),
      terminate: vi.fn(),
      send: vi.fn((payload: string, cb?: (err?: Error) => void) => {
        sent.push(JSON.parse(payload) as Record<string, unknown>);
        cb?.();
      }),
    };

    await hub.handleConnection(
      fakeWs as unknown as import("ws").WebSocket,
      "demo",
      0,
    );

    expect(sent.map((f) => f.type)).toEqual(["hello", "match_reset"]);
    expect(sent[1]?.lastSeq).toBe(total);
    hub.close();
  });

  it("returns 404 for unknown matchId on GET /api/matches/:id/leaderboard", async () => {
    const secret = "batch4-lb-404-secret-1234567890";
    const { requireAuth } = createAuthMiddleware(secret);
    const app = createApp({
      predictionsRouter: createPredictionsRouter({
        store: {
          matchExists: async (id) => id === "demo",
          createWithShareLock: vi.fn(),
          listByUser: vi.fn(),
          getLeaderboard: vi.fn(),
        },
        requireAuth,
        jwtSecret: secret,
      }),
    });

    const res = await request(app).get("/api/matches/does-not-exist/leaderboard");
    expect(res.status).toBe(404);
  });
});
