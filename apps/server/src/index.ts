import dns from "node:dns";
// Must run before any outbound network calls to avoid Docker/IPv6 stalls.
dns.setDefaultResultOrder("ipv4first");

import { createServer, type Server as HttpServer } from "node:http";
import { pathToFileURL } from "node:url";
import express, { type Express } from "express";
import {
  API_HEALTH_PATH,
  HEALTH_STATUS_OK,
  type HealthResponse,
} from "@krikbuzz/shared";
import { env } from "./env.js";
import { attachWebSocketServer, type AttachedWsServer } from "./ws/index.js";

export function createApp(instanceId: string = env.INSTANCE_ID): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));

  app.get(API_HEALTH_PATH, (_req, res) => {
    const body: HealthResponse = { status: HEALTH_STATUS_OK };
    res.setHeader("X-Instance-Id", instanceId);
    res.status(200).json(body);
  });

  return app;
}

export function createHttpAndWsServer(instanceId: string = env.INSTANCE_ID): {
  app: Express;
  server: HttpServer;
  wsServer: AttachedWsServer;
} {
  const app = createApp(instanceId);
  const server = createServer(app);
  const wsServer = attachWebSocketServer(server, instanceId);
  return { app, server, wsServer };
}

function startServer(): void {
  const { server, wsServer } = createHttpAndWsServer(env.INSTANCE_ID);

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(
      `[krikbuzz-server] instance=${env.INSTANCE_ID} listening on :${env.PORT}`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[krikbuzz-server] received ${signal}, shutting down...`);
    void wsServer
      .close()
      .catch(() => {})
      .finally(() => {
        server.close(() => {
          process.exit(0);
        });
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  startServer();
}
