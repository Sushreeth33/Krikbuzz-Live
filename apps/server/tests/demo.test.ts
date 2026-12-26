import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/index.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { createDemoRouter } from "../src/modules/demo/routes.js";
import {
  createDemoSimulatorLoop,
  createInMemoryDemoPauseStore,
} from "../src/modules/engine/simulator.js";

const TEST_JWT_SECRET = "test-secret-for-demo-route-rbac-123456";

function makeTokens() {
  const fanToken = signAuthToken(
    { id: "u-fan", email: "fan@example.com", name: "Fan", role: "fan" },
    TEST_JWT_SECRET,
    "1h",
  );
  const adminToken = signAuthToken(
    { id: "u-admin", email: "admin@example.com", name: "Admin", role: "admin" },
    TEST_JWT_SECRET,
    "1h",
  );
  return { fanToken, adminToken };
}

describe("Demo Control & Always-Live Simulator", () => {
  it("defaults to running on fresh boot, ignores 0 local clients, and enforces admin RBAC on mutating routes", async () => {
    const pauseStore = createInMemoryDemoPauseStore();
    const auth = createAuthMiddleware(TEST_JWT_SECRET);
    const { fanToken, adminToken } = makeTokens();

    const loop = createDemoSimulatorLoop({
      lock: {
        isLeader: () => true,
        start: async () => {},
        stop: async () => {},
      },
      bowl: async () => {},
      getActiveClientCount: () => 0,
      pauseStore,
      tickMs: 60_000,
    });
    loop.start();

    const app = createApp({ demoRouter: createDemoRouter(loop, auth) });

    // Fresh boot state: ALWAYS LIVE even with 0 local WS clients
    const initial = await request(app).get("/api/demo/status");
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual({
      running: true,
      manualPaused: false,
      idlePaused: false,
      activeClients: 0,
    });

    // Anonymous POST -> 401
    expect((await request(app).post("/api/demo/toggle")).status).toBe(401);
    expect((await request(app).post("/api/demo/pause")).status).toBe(401);
    expect((await request(app).post("/api/demo/resume")).status).toBe(401);

    // Fan POST -> 403
    expect(
      (
        await request(app)
          .post("/api/demo/toggle")
          .set("Authorization", `Bearer ${fanToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/demo/pause")
          .set("Authorization", `Bearer ${fanToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/demo/resume")
          .set("Authorization", `Bearer ${fanToken}`)
      ).status,
    ).toBe(403);

    // Admin pause -> 200
    const paused = await request(app)
      .post("/api/demo/pause")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(paused.status).toBe(200);
    expect(paused.body.manualPaused).toBe(true);
    expect(paused.body.running).toBe(false);

    // Admin resume -> 200
    const resumed = await request(app)
      .post("/api/demo/resume")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(resumed.status).toBe(200);
    expect(resumed.body.manualPaused).toBe(false);
    expect(resumed.body.running).toBe(true);

    loop.stop();
  });

  it("ticks immediately by default on leader even with 0 local sockets, and halts when admin pauses via shared pauseStore", async () => {
    const sharedPauseStore = createInMemoryDemoPauseStore();
    const auth = createAuthMiddleware(TEST_JWT_SECRET);
    const { adminToken } = makeTokens();
    const bowlSpy = vi.fn(async () => {});

    // Leader loop (app-1) with 0 local sockets
    const leaderLoop = createDemoSimulatorLoop({
      lock: {
        isLeader: () => true,
        start: async () => {},
        stop: async () => {},
      },
      bowl: bowlSpy,
      getActiveClientCount: () => 0,
      pauseStore: sharedPauseStore,
      tickMs: 25,
    });

    // Standby loop (app-2) receives admin POST /api/demo/toggle
    const standbyLoop = createDemoSimulatorLoop({
      lock: {
        isLeader: () => false,
        start: async () => {},
        stop: async () => {},
      },
      bowl: vi.fn(async () => {}),
      getActiveClientCount: () => 2,
      pauseStore: sharedPauseStore,
      tickMs: 25,
    });

    const standbyApp = createApp({
      demoRouter: createDemoRouter(standbyLoop, auth),
    });
    leaderLoop.start();

    // Leader ticks immediately on fresh boot even with 0 local WS clients
    await new Promise((r) => setTimeout(r, 90));
    expect(bowlSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    // Admin pauses on STANDBY instance -> leader halts immediately
    const pauseRes = await request(standbyApp)
      .post("/api/demo/toggle")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.manualPaused).toBe(true);

    const countAtPause = bowlSpy.mock.calls.length;
    await new Promise((r) => setTimeout(r, 110));
    expect(bowlSpy.mock.calls.length).toBe(countAtPause);

    leaderLoop.stop();
    standbyLoop.stop();
  });
});
