import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { computeScorecard, type BallRecord } from "@krikbuzz/shared";
import { DEV_FALLBACK_JWT_SECRET, parseEnv } from "../src/env.js";
import { createApp } from "../src/index.js";
import { createAuthMiddleware, createAuthRouter } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { createChatRouter } from "../src/modules/chat/routes.js";
import { createInMemoryChatRateLimiter } from "../src/modules/chat/rateLimit.js";
import { createGeminiClient } from "../src/modules/ai/gemini.js";
import { WsHub } from "../src/ws/hub.js";

describe("Batch 1 Production-Readiness Fixes", () => {
  it("rejects missing or default fallback JWT_SECRET in production mode", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
        REDIS_URL: "redis://localhost:6379",
      }),
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        JWT_SECRET: DEV_FALLBACK_JWT_SECRET,
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
        REDIS_URL: "redis://localhost:6379",
      }),
    ).toThrow(/JWT_SECRET/);

    const valid = parseEnv({
      NODE_ENV: "production",
      JWT_SECRET: "super-strong-prod-secret-value-987654",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
    });
    expect(valid.JWT_SECRET).toBe("super-strong-prod-secret-value-987654");
  });

  it("rate limits signup by IP with 429 and Retry-After", async () => {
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
        jwtSecret: "batch1-signup-rl-secret-123456",
        jwtExpiresIn: "1h",
        signupRateLimitMax: 2,
        signupRateLimitWindowMs: 60_000,
      }),
    });

    const r1 = await request(app).post("/api/auth/signup").send({
      email: "a@example.com",
      password: "password123",
      name: "User A",
    });
    expect(r1.status).toBe(201);

    const r2 = await request(app).post("/api/auth/signup").send({
      email: "b@example.com",
      password: "password123",
      name: "User B",
    });
    expect(r2.status).toBe(201);

    const r3 = await request(app).post("/api/auth/signup").send({
      email: "c@example.com",
      password: "password123",
      name: "User C",
    });
    expect(r3.status).toBe(429);
    expect(r3.headers["retry-after"]).toBeDefined();
  });

  it("returns 404 (never 500) for unknown matchId on chat routes and rejects WS hub creation", async () => {
    const secret = "batch1-chat-404-secret-123456";
    const { requireAuth } = createAuthMiddleware(secret);
    const fanToken = signAuthToken(
      { id: "u-fan", email: "fan@example.com", name: "Fan", role: "fan" },
      secret,
      "1h",
    );

    const app = createApp({
      chatRouter: createChatRouter({
        store: {
          matchExists: async (id) => id === "demo",
          listRecent: async () => [],
          insertMessage: async () => {
            throw new Error("Should not insert for unknown match");
          },
        },
        rateLimiter: createInMemoryChatRateLimiter(),
        gemini: createGeminiClient({}),
        requireAuth,
        publishEvent: async () => {},
      }),
    });

    const getRes = await request(app).get("/api/matches/nonexistent/chat");
    expect(getRes.status).toBe(404);

    const postRes = await request(app)
      .post("/api/matches/nonexistent/chat")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ text: "hello world" });
    expect(postRes.status).toBe(404);

    // WS hub rejects unknown matchId with 1008 and allocates zero state
    const hub = new WsHub({
      instanceId: "app-1",
      historyStore: {
        matchExists: async (id) => id === "demo",
        listMatchIds: async () => ["demo"],
        getLatestSeq: async () => 0,
        getLatestBalls: async () => [],
        getBallsRange: async () => [],
        getBallsPage: async () => [],
      },
    });
    const fakeWs = {
      readyState: 1, // WebSocket.OPEN
      close: vi.fn(),
      send: vi.fn(),
      on: vi.fn(),
      terminate: vi.fn(),
      bufferedAmount: 0,
    };

    await hub.handleConnection(
      fakeWs as unknown as import("ws").WebSocket,
      "does-not-exist",
      0,
    );
    expect(fakeWs.close).toHaveBeenCalledWith(
      1008,
      expect.stringMatching(/Unknown match/i),
    );
    expect(hub.getClientCount("does-not-exist")).toBe(0);
    expect(hub.getTotalClientCount()).toBe(0);
    hub.close();
  });

  it("recomputes exact innings total across more than 18 balls without truncation", () => {
    const balls: BallRecord[] = Array.from({ length: 24 }, (_, idx) => {
      const seq = idx + 1;
      const overNumber = Math.floor(idx / 6) + 1;
      const ballInOver = (idx % 6) + 1;
      return {
        matchId: "demo",
        cycle: 1,
        seq,
        innings: 1,
        overNumber,
        ballInOver,
        isLegal: true,
        runsBat: 2,
        extras: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        striker: "A1",
        nonStriker: "A2",
        bowler: "B1",
        commentary: "Two runs",
        commentarySource: "template",
        createdAt: new Date().toISOString(),
      };
    });

    const scorecard = computeScorecard(balls, { maxOvers: 5, target: null });
    expect(scorecard.totalRuns).toBe(48);
    expect(scorecard.legalBalls).toBe(24);
    expect(scorecard.overs).toBe("4.0");
  });
});
