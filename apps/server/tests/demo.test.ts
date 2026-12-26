import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/index.js";
import { createDemoRouter } from "../src/modules/demo/routes.js";
import {
  createDemoSimulatorLoop,
  createInMemoryDemoPauseStore,
} from "../src/modules/engine/simulator.js";

describe("Demo Control & Auto-Idle Guard", () => {
  it("starts paused by default, supports start/pause/resume/toggle, and reflects idlePaused when 0 clients connected", async () => {
    let activeClients = 1;
    const pauseStore = createInMemoryDemoPauseStore();
    const loop = createDemoSimulatorLoop({
      lock: {
        isLeader: () => true,
        start: async () => {},
        stop: async () => {},
      },
      bowl: async () => {},
      getActiveClientCount: () => activeClients,
      pauseStore,
      tickMs: 60_000,
    });
    loop.start();

    const app = createApp({ demoRouter: createDemoRouter(loop) });

    // Initial boot state: paused by default!
    const initial = await request(app).get("/api/demo/status");
    expect(initial.status).toBe(200);
    expect(initial.body).toEqual({
      running: false,
      manualPaused: true,
      idlePaused: false,
      activeClients: 1,
    });

    // Toggle starts the simulation
    const started = await request(app).post("/api/demo/toggle");
    expect(started.status).toBe(200);
    expect(started.body.manualPaused).toBe(false);
    expect(started.body.running).toBe(true);

    // Pause halts the simulation
    const paused = await request(app).post("/api/demo/pause");
    expect(paused.status).toBe(200);
    expect(paused.body.manualPaused).toBe(true);
    expect(paused.body.running).toBe(false);

    // Resume starts again
    const resumed = await request(app).post("/api/demo/resume");
    expect(resumed.status).toBe(200);
    expect(resumed.body.manualPaused).toBe(false);
    expect(resumed.body.running).toBe(true);

    // Drop WS clients to 0 -> auto-idle pauses without manual pause.
    activeClients = 0;
    const idle = await request(app).get("/api/demo/status");
    expect(idle.body).toEqual({
      running: false,
      manualPaused: false,
      idlePaused: true,
      activeClients: 0,
    });

    loop.stop();
  });

  it("starts paused without ticking, starts ticking on toggle, and halts immediately when paused via shared pauseStore", async () => {
    const sharedPauseStore = createInMemoryDemoPauseStore();
    const bowlSpy = vi.fn(async () => {});

    // Leader loop (e.g., app-1)
    const leaderLoop = createDemoSimulatorLoop({
      lock: {
        isLeader: () => true,
        start: async () => {},
        stop: async () => {},
      },
      bowl: bowlSpy,
      getActiveClientCount: () => 2,
      pauseStore: sharedPauseStore,
      tickMs: 25,
    });

    // Standby loop (e.g., app-2) receives POST /api/demo/toggle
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

    const standbyApp = createApp({ demoRouter: createDemoRouter(standbyLoop) });
    leaderLoop.start();

    // Verify zero ticks while paused by default on boot
    await new Promise((r) => setTimeout(r, 90));
    expect(bowlSpy).toHaveBeenCalledTimes(0);

    // Click Start Demo on STANDBY instance -> leader starts ticking!
    const startRes = await request(standbyApp).post("/api/demo/toggle");
    expect(startRes.status).toBe(200);
    expect(startRes.body.manualPaused).toBe(false);

    await new Promise((r) => setTimeout(r, 90));
    expect(bowlSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    // Click Pause Demo on STANDBY instance -> leader stops ticking immediately!
    const pauseRes = await request(standbyApp).post("/api/demo/toggle");
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.manualPaused).toBe(true);

    const countAtPause = bowlSpy.mock.calls.length;
    await new Promise((r) => setTimeout(r, 110));
    expect(bowlSpy.mock.calls.length).toBe(countAtPause);

    leaderLoop.stop();
    standbyLoop.stop();
  });
});
