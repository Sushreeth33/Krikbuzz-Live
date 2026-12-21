import dns from "node:dns";
// Must run before any outbound network calls to avoid Docker/IPv6 stalls.
dns.setDefaultResultOrder("ipv4first");

import { createServer, type Server as HttpServer } from "node:http";
import { pathToFileURL } from "node:url";
import express, { type Express, type Router } from "express";
import {
  API_HEALTH_PATH,
  HEALTH_STATUS_OK,
  type HealthResponse,
} from "@krikbuzz/shared";
import { env } from "./env.js";
import { closeDbPool, db } from "./db/index.js";
import { createAdvisoryLock } from "./db/advisoryLock.js";
import { createRedisClients } from "./redis/index.js";
import { createAuthMiddleware, createAuthRouter } from "./modules/auth/routes.js";
import { createPgUserStore } from "./modules/auth/store.js";
import {
  createDemoSimulatorLoop,
  createSimulatorService,
} from "./modules/engine/simulator.js";
import { createMatchesRouter } from "./modules/matches/routes.js";
import { attachWebSocketServer, type AttachedWsServer } from "./ws/index.js";

export interface AppMountOptions {
  instanceId?: string;
  authRouter?: Router;
  matchesRouter?: Router;
}

export function createApp(
  instanceIdOrOptions: string | AppMountOptions = env.INSTANCE_ID,
): Express {
  const opts: AppMountOptions =
    typeof instanceIdOrOptions === "string"
      ? { instanceId: instanceIdOrOptions }
      : instanceIdOrOptions;
  const instanceId = opts.instanceId ?? env.INSTANCE_ID;

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));

  app.get(API_HEALTH_PATH, (_req, res) => {
    const body: HealthResponse = { status: HEALTH_STATUS_OK };
    res.setHeader("X-Instance-Id", instanceId);
    res.status(200).json(body);
  });

  if (opts.authRouter) {
    app.use("/api/auth", opts.authRouter);
  }
  if (opts.matchesRouter) {
    app.use("/api/matches", opts.matchesRouter);
  }

  return app;
}

export function createHttpAndWsServer(
  instanceIdOrOptions: string | AppMountOptions = env.INSTANCE_ID,
): {
  app: Express;
  server: HttpServer;
  wsServer: AttachedWsServer;
} {
  const instanceId =
    typeof instanceIdOrOptions === "string"
      ? instanceIdOrOptions
      : instanceIdOrOptions.instanceId ?? env.INSTANCE_ID;
  const app = createApp(instanceIdOrOptions);
  const server = createServer(app);
  const wsServer = attachWebSocketServer(server, instanceId);
  return { app, server, wsServer };
}

function startServer(): void {
  const redis = createRedisClients(env.REDIS_URL);
  const advisoryLock = createAdvisoryLock(env.DATABASE_URL);

  void redis.redisPub.connect().catch((err) => {
    console.warn("[redis] redisPub initial connect failed:", err.message);
  });

  const userStore = createPgUserStore(db);
  const { requireAuth, requireAdmin } = createAuthMiddleware(env.JWT_SECRET);
  const authRouter = createAuthRouter(userStore, {
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
  });

  const { bowlNextDelivery } = createSimulatorService(
    db,
    async (matchId, event) => {
      if (redis.redisPub.status === "ready") {
        await redis.redisPub.publish(
          `match:${matchId}:events`,
          JSON.stringify(event),
        );
      }
    },
  );

  const matchesRouter = createMatchesRouter({
    db,
    bowlNextDelivery,
    requireAuth,
    requireAdmin,
  });

  const { server, wsServer } = createHttpAndWsServer({
    instanceId: env.INSTANCE_ID,
    authRouter,
    matchesRouter,
  });

  const simulatorLoop = createDemoSimulatorLoop({
    lock: advisoryLock,
    bowl: (matchId) => bowlNextDelivery(matchId),
    matchId: "demo",
    tickMs: env.SIMULATOR_TICK_MS,
  });

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(
      `[krikbuzz-server] instance=${env.INSTANCE_ID} listening on :${env.PORT}`,
    );
    if (env.ENABLE_SIMULATOR) {
      void advisoryLock.start().catch((err) => {
        console.warn("[leader-lock] start failed:", err.message);
      });
      simulatorLoop.start();
    }
  });

  const shutdown = (signal: string) => {
    console.log(`[krikbuzz-server] received ${signal}, shutting down...`);
    simulatorLoop.stop();
    void Promise.allSettled([
      advisoryLock.stop(),
      wsServer.close(),
      redis.close(),
      closeDbPool(),
    ]).finally(() => {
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
