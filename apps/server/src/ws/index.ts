import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  WS_HEARTBEAT_INTERVAL_MS,
  WS_PATH,
  type WsHelloEvent,
} from "@krikbuzz/shared";
import type { WsHub } from "./hub.js";

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

export interface AttachedWsServer {
  wss: WebSocketServer;
  close: () => Promise<void>;
}

function parseWsQuery(req: IncomingMessage): { matchId: string; since: number } {
  try {
    const url = new URL(req.url ?? WS_PATH, "http://localhost");
    const matchId = url.searchParams.get("matchId")?.trim() || "demo";
    const sinceParam = url.searchParams.get("since");
    const parsed = sinceParam !== null ? Number(sinceParam) : 0;
    const since =
      Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
    return { matchId, since };
  } catch {
    return { matchId: "demo", since: 0 };
  }
}

/**
 * Attaches a native RFC 6455 `ws` server at `/ws`.
 * When `hub` is provided, delegates replay, synchronous ring handoff, and live
 * fan-out to `WsHub`; otherwise falls back to the walking-skeleton `hello` frame.
 */
export function attachWebSocketServer(
  httpServer: HttpServer,
  instanceId: string,
  hub?: WsHub,
): AttachedWsServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: WS_PATH,
    maxPayload: 64 * 1024,
  });

  wss.on("connection", (ws: AliveWebSocket, req: IncomingMessage) => {
    ws.isAlive = true;

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    if (hub) {
      const { matchId, since } = parseWsQuery(req);
      void hub.handleConnection(ws, matchId, since);
      return;
    }

    const hello: WsHelloEvent = {
      type: "hello",
      instanceId,
      lastSeq: 0,
    };

    ws.send(JSON.stringify(hello));
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients as Set<AliveWebSocket>) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, WS_HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  const close = async (): Promise<void> => {
    clearInterval(heartbeat);
    hub?.close();
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve, reject) => {
      wss.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  };

  return { wss, close };
}
