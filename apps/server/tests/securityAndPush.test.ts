import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/index.js";
import { assertSafeAdminPassword, parseEnv } from "../src/env.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { createPushRouter } from "../src/modules/push/routes.js";
import {
  sendTestPushNotification,
  type PushSender,
  type PushSubscriptionRecord,
  type PushSubscriptionStore,
} from "../src/modules/push/service.js";
import {
  InvalidSimulationInputError,
  createSimulatorService,
} from "../src/modules/engine/simulator.js";
import type { AppDatabase } from "../src/db/index.js";

const VALID_JWT = "super-strong-prod-secret-value-987654";

describe("Security, Push 404/timeout & Simulator striker validation", () => {
  it("rejects replace_with placeholders for JWT_SECRET and ADMIN_PASSWORD in production", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
        REDIS_URL: "redis://localhost:6379",
        JWT_SECRET: "REPLACE_WITH_STRONG_RANDOM_SECRET_AT_LEAST_32_CHARS",
      }),
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
        REDIS_URL: "redis://localhost:6379",
        JWT_SECRET: VALID_JWT,
        ADMIN_PASSWORD: "REPLACE_WITH_STRONG_ADMIN_PASSWORD",
      }),
    ).toThrow(/ADMIN_PASSWORD/);

    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://u:p@localhost:5432/db",
        REDIS_URL: "redis://localhost:6379",
        JWT_SECRET: VALID_JWT,
        ADMIN_PASSWORD: "my_replace_with_value",
      }),
    ).toThrow(/ADMIN_PASSWORD/);

    expect(() => assertSafeAdminPassword("REPLACE_WITH_ANY")).toThrow(
      /ADMIN_PASSWORD/,
    );
    expect(() => assertSafeAdminPassword("StrongUniquePass!99")).not.toThrow();

    const ok = parseEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      JWT_SECRET: VALID_JWT,
      ADMIN_PASSWORD: "StrongUniquePass!99",
    });
    expect(ok.ADMIN_PASSWORD).toBe("StrongUniquePass!99");
  });

  it("returns 404 on POST /api/push/subscribe for an unknown matchId", async () => {
    const secret = "push-404-test-secret-0123456789ab";
    const { requireAuth } = createAuthMiddleware(secret);
    const token = signAuthToken(
      {
        id: crypto.randomUUID(),
        email: "fan@example.com",
        name: "Fan",
        role: "fan",
      },
      secret,
      "1h",
    );
    const upsert = vi.fn();
    const store: PushSubscriptionStore = {
      matchExists: async (id) => id === "demo",
      upsert,
      deleteByEndpoint: async () => false,
      listByMatch: async () => [],
      markSent: async () => {},
    };
    const sender: PushSender = {
      enabled: true,
      publicKey: "PUB",
      send: vi.fn(async () => {}),
    };
    const app = createApp({
      pushRouter: createPushRouter({ store, sender, requireAuth }),
    });

    const res = await request(app)
      .post("/api/push/subscribe")
      .set("Authorization", `Bearer ${token}`)
      .send({
        matchId: "unknown-match",
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/abc",
          keys: { p256dh: "p", auth: "a" },
        },
      });

    expect(res.status).toBe(404);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("logs test-push failures and times out hung push sends cleanly", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const sub: PushSubscriptionRecord = {
        id: "s1",
        userId: "u1",
        matchId: "demo",
        endpoint: "https://fcm.googleapis.com/fcm/send/slow",
        p256dh: "p",
        auth: "a",
        lastSentAt: null,
      };
      const store: PushSubscriptionStore = {
        upsert: async () => sub,
        deleteByEndpoint: async () => true,
        listByMatch: async () => [sub],
        markSent: async () => {},
      };

      const failingSender: PushSender = {
        enabled: true,
        publicKey: "PUB",
        send: async () => {
          throw Object.assign(new Error("upstream 502"), { statusCode: 502 });
        },
      };
      expect(await sendTestPushNotification(failingSender, store, sub, 50)).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("[web-push] test push failed"),
        "upstream 502",
      );

      const hangingSender: PushSender = {
        enabled: true,
        publicKey: "PUB",
        send: () => new Promise<void>(() => {}),
      };
      expect(await sendTestPushNotification(hangingSender, store, sub, 25)).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("[web-push] test push failed"),
        expect.stringMatching(/timed out/i),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("rejects a simulated ball when final resolved striker equals nonStriker", async () => {
    const makeFakeDb = () => {
      const tx = {
        select: () => ({
          from: () => ({
            where: () => ({
              for: async () => [
                {
                  id: "sandbox",
                  teamA: "Chennai Chargers",
                  teamB: "Delhi Dynamos",
                  status: "live",
                  cycle: 1,
                  currentInnings: 1,
                  currentOver: 1,
                  currentLegalBall: 0,
                  latestSeq: 0,
                  maxOvers: 5,
                  target: null,
                  openCycle: 1,
                  openInnings: 1,
                  openOver: 1,
                },
              ],
              orderBy: async () => [],
            }),
          }),
        }),
        insert: vi.fn(() => {
          throw new Error("Should not insert invalid ball");
        }),
      };
      return {
        transaction: async <T,>(cb: (t: typeof tx) => Promise<T>) => cb(tx),
      } as unknown as AppDatabase;
    };

    const { bowlNextDelivery } = createSimulatorService(makeFakeDb());

    // Partial override: default nonStriker is Ishaan Nair; overriding striker to Ishaan Nair collides.
    await expect(
      bowlNextDelivery("sandbox", {
        striker: "Ishaan Nair",
        runsBat: 1,
        extraType: null,
        isWicket: false,
      }),
    ).rejects.toThrow(InvalidSimulationInputError);

    // Explicit identical override
    await expect(
      bowlNextDelivery("sandbox", {
        striker: "Rohit Verma",
        nonStriker: "Rohit Verma",
        runsBat: 0,
        extraType: null,
        isWicket: false,
      }),
    ).rejects.toThrow(InvalidSimulationInputError);
  });
});
