import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/index.js";
import {
  createAuthMiddleware,
  createAuthRouter,
} from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { hashPassword } from "../src/modules/auth/password.js";
import type { StoredUser, UserStore } from "../src/modules/auth/store.js";
import { createMatchesRouter } from "../src/modules/matches/routes.js";
import type { AppDatabase } from "../src/db/index.js";

const TEST_JWT_SECRET = "test-secret-for-auth-rbac-verification-123";

function createInMemoryUserStore(): UserStore {
  const byEmail = new Map<string, StoredUser>();

  return {
    async findByEmail(email) {
      return byEmail.get(email.trim().toLowerCase()) ?? null;
    },
    async createUser(input) {
      const user: StoredUser = {
        id: crypto.randomUUID(),
        email: input.email.trim().toLowerCase(),
        passwordHash: input.passwordHash,
        name: input.name,
        role: input.role,
        createdAt: new Date(),
      };
      byEmail.set(user.email, user);
      return user;
    },
  };
}

describe("Auth & RBAC Contract Tests", () => {
  function setupApp() {
    const userStore = createInMemoryUserStore();
    const { requireAuth, requireAdmin } = createAuthMiddleware(TEST_JWT_SECRET);
    const authRouter = createAuthRouter(userStore, {
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: "1h",
    });

    const bowlMock = vi.fn(async (matchId: string) => ({
      ball: {
        matchId,
        cycle: 1,
        seq: 1,
        innings: 1 as const,
        overNumber: 1,
        ballInOver: 1,
        isLegal: true,
        runsBat: 4,
        extras: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        playerOut: null,
        striker: "Rohit Verma",
        nonStriker: "Ishaan Nair",
        bowler: "Bhuvneshwar Das",
        commentary: "FOUR!",
        commentarySource: "template" as const,
        createdAt: new Date().toISOString(),
      },
      inningsEnded: false,
      cycleReset: false,
      reason: null,
    }));

    const matchesRouter = createMatchesRouter({
      db: {} as AppDatabase,
      bowlNextDelivery: bowlMock,
      requireAuth,
      requireAdmin,
    });

    const app = createApp({
      instanceId: "test-auth-1",
      authRouter,
      matchesRouter,
    });

    return { app, userStore, bowlMock };
  }

  it("POST /api/auth/signup lowercases email, ignores client role:'admin', and hashes password with scrypt", async () => {
    const { app, userStore } = setupApp();

    const res = await request(app).post("/api/auth/signup").send({
      email: "Fan.User@Example.COM",
      password: "securepassword123",
      name: "Test Fan",
      role: "admin",
    });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe("fan.user@example.com");
    expect(res.body.user.role).toBe("fan");
    expect(typeof res.body.token).toBe("string");

    const stored = await userStore.findByEmail("fan.user@example.com");
    expect(stored).not.toBeNull();
    expect(stored!.passwordHash).toContain(":");
    expect(stored!.passwordHash).not.toContain("securepassword123");
    expect(stored!.role).toBe("fan");
  });

  it("POST /api/auth/login verifies credentials and rejects invalid password", async () => {
    const { app, userStore } = setupApp();
    const passwordHash = await hashPassword("correct-horse-battery");
    await userStore.createUser({
      email: "fan@example.com",
      passwordHash,
      name: "Fan",
      role: "fan",
    });

    const bad = await request(app).post("/api/auth/login").send({
      email: "fan@example.com",
      password: "wrong-password",
    });
    expect(bad.status).toBe(401);

    const ok = await request(app).post("/api/auth/login").send({
      email: "FAN@example.com",
      password: "correct-horse-battery",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.user.role).toBe("fan");
    expect(typeof ok.body.token).toBe("string");
  });

  it("POST /api/matches/:id/simulate returns 401 unauthenticated, 403 for fan, and 201 for admin", async () => {
    const { app, bowlMock } = setupApp();

    // Unauthenticated -> 401
    const unauth = await request(app).post("/api/matches/sandbox/simulate").send({});
    expect(unauth.status).toBe(401);

    // Fan signup -> 403 on simulate
    const signup = await request(app).post("/api/auth/signup").send({
      email: "regular@example.com",
      password: "password1234",
      name: "Regular Fan",
      role: "admin",
    });
    const fanToken = signup.body.token as string;

    const fanRes = await request(app)
      .post("/api/matches/sandbox/simulate")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ runsBat: 6 });
    expect(fanRes.status).toBe(403);
    expect(bowlMock).not.toHaveBeenCalled();

    // Admin token -> 201
    const adminToken = signAuthToken(
      {
        id: crypto.randomUUID(),
        email: "admin@krikbuzz.local",
        name: "Admin",
        role: "admin",
      },
      TEST_JWT_SECRET,
      "1h",
    );

    const adminRes = await request(app)
      .post("/api/matches/sandbox/simulate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ runsBat: 4 });
    expect(adminRes.status).toBe(201);
    expect(bowlMock).toHaveBeenCalledTimes(1);
    expect(bowlMock).toHaveBeenCalledWith("sandbox", { runsBat: 4 });
  });
});
