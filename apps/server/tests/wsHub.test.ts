import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  enforceWsFrameInvariant,
  WS_PATH,
  type BallRecord,
} from "@krikbuzz/shared";
import { createHttpAndWsServer } from "../src/index.js";
import { WsHub, type BallHistoryStore } from "../src/ws/hub.js";

function makeBall(seq: number, commentary = `Template ball ${seq}`): BallRecord {
  const overNumber = Math.floor((seq - 1) / 6) + 1;
  const ballInOver = ((seq - 1) % 6) + 1;
  return {
    matchId: "demo",
    cycle: 1,
    seq,
    innings: 1,
    overNumber,
    ballInOver,
    isLegal: true,
    runsBat: seq % 4 === 0 ? 4 : 1,
    extras: 0,
    extraType: null,
    isWicket: false,
    wicketType: null,
    playerOut: null,
    striker: "Rohit Verma",
    nonStriker: "Ishaan Nair",
    bowler: "Bhuvneshwar Das",
    commentary,
    commentarySource: "template",
    createdAt: new Date().toISOString(),
  };
}

function createInMemoryHistoryStore(initialBalls: BallRecord[]) {
  const store: BallRecord[] = [...initialBalls];
  const getBallsPageSpy = vi.fn(
    async (matchId: string, afterSeq: number, limit: number) =>
      store
        .filter((b) => b.matchId === matchId && b.seq > afterSeq)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit),
  );
  const getBallsRangeSpy = vi.fn(
    async (matchId: string, afterSeq: number, upToSeq: number) =>
      store
        .filter(
          (b) => b.matchId === matchId && b.seq > afterSeq && b.seq <= upToSeq,
        )
        .sort((a, b) => a.seq - b.seq),
  );

  const historyStore: BallHistoryStore = {
    async listMatchIds() {
      return ["demo"];
    },
    async getLatestSeq(matchId) {
      const filtered = store.filter((b) => b.matchId === matchId);
      return filtered.length === 0
        ? 0
        : Math.max(...filtered.map((b) => b.seq));
    },
    async getLatestBalls(matchId, limit) {
      return store
        .filter((b) => b.matchId === matchId)
        .sort((a, b) => a.seq - b.seq)
        .slice(-limit);
    },
    getBallsRange: getBallsRangeSpy,
    getBallsPage: getBallsPageSpy,
  };

  return { store, historyStore, getBallsPageSpy, getBallsRangeSpy };
}

function collectFrames(
  wsUrl: string,
  expectedCount: number,
  timeoutMs = 5_000,
): Promise<{ ws: WebSocket; frames: Array<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const frames: Array<Record<string, unknown>> = [];
    const timer = setTimeout(() => {
      ws.terminate();
      reject(
        new Error(
          `Timed out waiting for ${expectedCount} frames (received ${frames.length})`,
        ),
      );
    }, timeoutMs);

    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
      frames.push(frame);
      if (frames.length >= expectedCount) {
        clearTimeout(timer);
        resolve({ ws, frames });
      }
    });

    ws.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe("Milestone 3: WsHub 1,000-ball ring, gap-filler & paged replay", () => {
  let cleanup: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanup) {
      await cleanup();
      cleanup = null;
    }
  });

  it("warms up ring capped to ringSize and patches commentary_update in-place", async () => {
    const balls = Array.from({ length: 1_050 }, (_, i) => makeBall(i + 1));
    const { historyStore } = createInMemoryHistoryStore(balls);

    const hub = new WsHub({
      instanceId: "app-1",
      historyStore,
      ringSize: 1_000,
    });
    await hub.warmUp(["demo"]);

    const ring = hub.getRingSnapshot("demo");
    expect(ring).toHaveLength(1_000);
    expect(ring[0]!.seq).toBe(51);
    expect(ring[999]!.seq).toBe(1_050);
    expect(hub.getLastSeq("demo")).toBe(1_050);

    await hub.handlePubSubEvent("demo", {
      type: "commentary_update",
      ballSeq: 1_040,
      commentary: "AI upgraded line for ball 1040!",
      commentarySource: "ai",
    });

    const patched = hub.getRingSnapshot("demo").find((b) => b.seq === 1_040)!;
    expect(patched.commentary).toBe("AI upgraded line for ball 1040!");
    expect(patched.commentarySource).toBe("ai");
  });

  it("fills gaps from DB in strictly ascending order and drops duplicate seq <= lastSeq", async () => {
    const { store, historyStore, getBallsRangeSpy } = createInMemoryHistoryStore([
      makeBall(1),
    ]);
    const hub = new WsHub({ instanceId: "app-1", historyStore });
    await hub.warmUp(["demo"]);

    const { server, wsServer } = createHttpAndWsServer({
      instanceId: "app-1",
      hub,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanup = async () => {
      await wsServer.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    const port = (server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}?matchId=demo&since=1`);
    const frames: Array<Record<string, unknown>> = [];
    ws.on("message", (raw) => {
      frames.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });

    await new Promise<void>((resolve) => {
      const check = () => {
        if (frames.length >= 1) resolve();
        else setTimeout(check, 10);
      };
      check();
    });

    // Simulate missing Pub/Sub frames 2 and 3; only seq=4 arrives via Pub/Sub.
    store.push(makeBall(2), makeBall(3), makeBall(4));

    await hub.handlePubSubEvent("demo", {
      type: "ball",
      seq: 2,
      ball: makeBall(2),
    });
    // Wait: to test true gap-fill, reset to new hub or jump to 7!
    store.push(makeBall(5), makeBall(6), makeBall(7));
    // Duplicate seq=1 should be dropped
    await hub.handlePubSubEvent("demo", {
      type: "ball",
      seq: 1,
      ball: makeBall(1),
    });
    // Jump directly from 2 -> 7
    await hub.handlePubSubEvent("demo", {
      type: "ball",
      seq: 7,
      ball: makeBall(7),
    });

    await new Promise<void>((resolve) => {
      const check = () => {
        if (frames.length >= 7) resolve();
        else setTimeout(check, 10);
      };
      check();
    });
    ws.close();

    expect(getBallsRangeSpy).toHaveBeenCalledWith("demo", 2, 7);
    const ballSeqs = frames
      .filter((f) => f.type === "ball")
      .map((f) => f.seq);
    expect(ballSeqs).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it("replays >100 balls in DB pages and hands off synchronously to live room with zero gaps/dups", async () => {
    // 250 balls in DB, ringSize=80 -> balls 1..170 must be paged from DB (2 pages of 100),
    // balls 171..250 come from the ring, and 251..253 arrive live.
    const initial = Array.from({ length: 250 }, (_, i) => makeBall(i + 1));
    const { store, historyStore, getBallsPageSpy } =
      createInMemoryHistoryStore(initial);

    const hub = new WsHub({
      instanceId: "app-2",
      historyStore,
      ringSize: 80,
      replayPageSize: 100,
    });
    await hub.warmUp(["demo"]);

    const { server, wsServer } = createHttpAndWsServer({
      instanceId: "app-2",
      hub,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanup = async () => {
      await wsServer.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    const port = (server.address() as AddressInfo).port;
    const { ws, frames } = await collectFrames(
      `ws://127.0.0.1:${port}${WS_PATH}?matchId=demo&since=0`,
      251, // 1 hello + 250 balls
    );

    // Push 3 live balls after handoff
    const liveFramesPromise = new Promise<void>((resolve) => {
      const handler = () => {
        if (frames.length >= 254) {
          ws.off("message", handler);
          resolve();
        }
      };
      ws.on("message", handler);
    });

    for (const seq of [251, 252, 253]) {
      const b = makeBall(seq);
      store.push(b);
      await hub.handlePubSubEvent("demo", { type: "ball", seq, ball: b });
    }
    await liveFramesPromise;
    ws.close();

    expect(getBallsPageSpy).toHaveBeenCalledTimes(2);
    expect(frames[0]).toEqual({
      type: "hello",
      instanceId: "app-2",
      lastSeq: 250,
    });
    expect("seq" in frames[0]!).toBe(false);

    const ballSeqs = frames
      .filter((f) => f.type === "ball")
      .map((f) => f.seq as number);
    expect(ballSeqs).toHaveLength(253);
    expect(ballSeqs).toEqual(Array.from({ length: 253 }, (_, i) => i + 1));
  });

  it("reconciles missing final Pub/Sub frame via DB check", async () => {
    const { store, historyStore } = createInMemoryHistoryStore([makeBall(1)]);
    const hub = new WsHub({ instanceId: "app-1", historyStore });
    await hub.warmUp(["demo"]);

    // DB advances to seq=2 without a Pub/Sub frame.
    store.push(makeBall(2));
    const recovered = await hub.reconcileMatch("demo");

    expect(recovered).toBe(1);
    expect(hub.getLastSeq("demo")).toBe(2);
  });

  it("enforces top-level `seq` ONLY on type='ball' frames", async () => {
    const strippedChat = enforceWsFrameInvariant({
      type: "chat",
      seq: 99,
      message: { text: "hi" },
    });
    expect("seq" in strippedChat).toBe(false);

    const keptBall = enforceWsFrameInvariant({
      type: "ball",
      seq: 42,
    });
    expect(keptBall.seq).toBe(42);

    const { historyStore } = createInMemoryHistoryStore([]);
    const hub = new WsHub({ instanceId: "app-1", historyStore });
    await hub.warmUp(["demo"]);

    const { server, wsServer } = createHttpAndWsServer({
      instanceId: "app-1",
      hub,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanup = async () => {
      await wsServer.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    const port = (server.address() as AddressInfo).port;
    const { ws, frames } = await collectFrames(
      `ws://127.0.0.1:${port}${WS_PATH}?matchId=demo&since=0`,
      1,
    );

    const gotNonBall = new Promise<Record<string, unknown>>((resolve) => {
      ws.once("message", (raw) => {
        resolve(JSON.parse(raw.toString()) as Record<string, unknown>);
      });
    });

    await hub.handlePubSubEvent("demo", {
      type: "prediction_window",
      seq: 999,
      cycle: 1,
      innings: 1,
      over: 2,
    } as Record<string, unknown>);

    const received = await gotNonBall;
    ws.close();

    expect("seq" in frames[0]!).toBe(false);
    expect(received.type).toBe("prediction_window");
    expect("seq" in received).toBe(false);
  });
});
