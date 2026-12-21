import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  WS_HEARTBEAT_INTERVAL_MS,
  WS_PATH,
  type WsHelloEvent,
} from "@krikbuzz/shared";

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

export interface AttachedWsServer {
  wss: WebSocketServer;
  close: () => Promise<void>;
}

/**
 * Attaches a native RFC 6455 `ws` server at `/ws`.
 * Immediately greets each client with a `hello` frame (using `lastSeq`, never top-level `seq`).
 */
export function attachWebSocketServer(
  httpServer: HttpServer,
  instanceId: string,
): AttachedWsServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: WS_PATH,
    maxPayload: 64 * 1024,
  });

  wss.on("connection", (ws: AliveWebSocket) => {
    ws.isAlive = true;

    ws.on("pong", () => {
      ws.isAlive = true;
    });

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
