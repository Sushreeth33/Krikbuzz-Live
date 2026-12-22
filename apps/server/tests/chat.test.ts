import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { ChatMessageRecord, WsChatEvent } from "@krikbuzz/shared";
import { createApp } from "../src/index.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";
import {
  CHAT_RATE_LIMIT_LUA,
  createInMemoryChatRateLimiter,
} from "../src/modules/chat/rateLimit.js";
import { createChatRouter } from "../src/modules/chat/routes.js";
import type { ChatStore } from "../src/modules/chat/store.js";

const JWT_SECRET = "chat-test-secret-0123456789abcdef";

function createInMemoryChatStore() {
  const rows: ChatMessageRecord[] = [];
  const store: ChatStore = {
    async listRecent(matchId, limit = 50) {
      return rows.filter((r) => r.matchId === matchId).slice(-limit);
    },
    async insertMessage(input) {
      const msg: ChatMessageRecord = {
        id: crypto.randomUUID(),
        matchId: input.matchId,
        userId: input.userId,
        userName: input.userName,
        text: input.text,
        createdAt: new Date().toISOString(),
      };
      rows.push(msg);
      return msg;
    },
  };
  return { rows, store };
}

function makeFanToken(name = "Ravi") {
  return signAuthToken(
    {
      id: crypto.randomUUID(),
      email: `${name.toLowerCase()}@example.com`,
      name,
      role: "fan",
    },
    JWT_SECRET,
    "1h",
  );
}

describe("Milestone 4: Fan Chat, Lua Rate Limit & 2-Tier Moderation", () => {
  it("defines atomic Lua script using Redis server TIME, unique member suffix, and EXPIRE", () => {
    expect(CHAT_RATE_LIMIT_LUA).toContain("redis.call('TIME')");
    expect(CHAT_RATE_LIMIT_LUA).toContain("ZREMRANGEBYSCORE");
    expect(CHAT_RATE_LIMIT_LUA).toContain("ZADD");
    expect(CHAT_RATE_LIMIT_LUA).toContain("EXPIRE");
    expect(CHAT_RATE_LIMIT_LUA).toContain("uniqueSuffix");
  });

  it("allows exactly 5 messages in 10s under concurrent burst and returns 429 + Retry-After for the rest", async () => {
    const { store } = createInMemoryChatStore();
    const published: WsChatEvent[] = [];
    const gemini: GeminiClient = {
      isConfigured: false,
      generateJson: vi.fn(),
    };
    const { requireAuth } = createAuthMiddleware(JWT_SECRET);

    const app = createApp({
      chatRouter: createChatRouter({
        store,
        rateLimiter: createInMemoryChatRateLimiter(5, 10_000),
        gemini,
        requireAuth,
        publishEvent: (_matchId, evt) => {
          published.push(evt);
        },
      }),
    });

    const token = makeFanToken("BurstUser");
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .post("/api/matches/demo/chat")
          .set("Authorization", `Bearer ${token}`)
          .send({ text: `Go team! Shot #${idx + 1}` }),
      ),
    );

    const allowed = responses.filter((r) => r.status === 201);
    const limited = responses.filter((r) => r.status === 429);

    expect(allowed).toHaveLength(5);
    expect(limited).toHaveLength(5);
    for (const r of limited) {
      expect(Number(r.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    }

    expect(published).toHaveLength(5);
    for (const evt of published) {
      expect(evt.type).toBe("chat");
      expect("seq" in evt).toBe(false);
    }
  });

  it("blocks English & Hindi/Hinglish abuse at Tier 1 with HTTP 422", async () => {
    const { store, rows } = createInMemoryChatStore();
    const gemini: GeminiClient = {
      isConfigured: true,
      generateJson: vi.fn(),
    };
    const { requireAuth } = createAuthMiddleware(JWT_SECRET);
    const app = createApp({
      chatRouter: createChatRouter({
        store,
        rateLimiter: createInMemoryChatRateLimiter(10, 10_000),
        gemini,
        requireAuth,
        publishEvent: vi.fn(),
      }),
    });

    const token = makeFanToken("ModUser");

    const enAbuse = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "You are a fucking idiot" });
    expect(enAbuse.status).toBe(422);

    const hiAbuse = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "yaar ye umpire chutiya hai" });
    expect(hiAbuse.status).toBe(422);

    expect(gemini.generateJson).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
  });

  it("returns HTTP 422 on Tier 2 Gemini safety block and falls back gracefully on timeout", async () => {
    const { store } = createInMemoryChatStore();
    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        text: null,
        safetyBlocked: true,
        reason: "Prompt blocked: SAFETY",
      })
      .mockResolvedValueOnce({
        ok: false,
        text: null,
        safetyBlocked: false,
        reason: "aborted timeout",
      });

    const gemini: GeminiClient = {
      isConfigured: true,
      generateJson,
    };
    const { requireAuth } = createAuthMiddleware(JWT_SECRET);
    const publishEvent = vi.fn();

    const app = createApp({
      chatRouter: createChatRouter({
        store,
        rateLimiter: createInMemoryChatRateLimiter(10, 10_000),
        gemini,
        requireAuth,
        publishEvent,
      }),
    });

    const token = makeFanToken("GeminiMod");

    const blocked = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Subtly hateful message" });
    expect(blocked.status).toBe(422);

    const fallbackOk = await request(app)
      .post("/api/matches/demo/chat")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "What a brilliant cover drive!" });
    expect(fallbackOk.status).toBe(201);
    expect(publishEvent).toHaveBeenCalledTimes(1);

    const list = await request(app).get("/api/matches/demo/chat");
    expect(list.status).toBe(200);
    expect(list.body.messages).toHaveLength(1);
    expect(list.body.messages[0].text).toBe("What a brilliant cover drive!");
  });
});
