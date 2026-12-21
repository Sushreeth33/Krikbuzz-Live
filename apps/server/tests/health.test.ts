import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import {
  API_HEALTH_PATH,
  HEALTH_STATUS_OK,
  WS_PATH,
  type WsHelloEvent,
} from "@krikbuzz/shared";
import { createApp, createHttpAndWsServer } from "../src/index.js";

describe("Milestone 1 Walking Skeleton", () => {
  let closeActiveServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeActiveServer) {
      await closeActiveServer();
      closeActiveServer = null;
    }
  });

  it("GET /api/health returns 200, { status: 'ok' }, and X-Instance-Id header", async () => {
    const app = createApp("app-test-1");

    const response = await request(app).get(API_HEALTH_PATH);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: HEALTH_STATUS_OK });
    expect(response.headers["x-instance-id"]).toBe("app-test-1");
  });

  it("WS /ws immediately sends a hello frame with instanceId and lastSeq: 0", async () => {
    const { server, wsServer } = createHttpAndWsServer("app-ws-1");

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    closeActiveServer = async () => {
      await wsServer.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };

    const address = server.address() as AddressInfo;
    const wsUrl = `ws://127.0.0.1:${address.port}${WS_PATH}`;

    const message = await new Promise<WsHelloEvent>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timeout = setTimeout(() => {
        ws.terminate();
        reject(new Error("Timed out waiting for WS hello frame"));
      }, 3_000);

      ws.once("message", (raw) => {
        clearTimeout(timeout);
        const parsed = JSON.parse(raw.toString()) as WsHelloEvent;
        ws.close();
        resolve(parsed);
      });

      ws.once("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    expect(message).toEqual({
      type: "hello",
      instanceId: "app-ws-1",
      lastSeq: 0,
    });
    expect("seq" in message).toBe(false);
  });
});
