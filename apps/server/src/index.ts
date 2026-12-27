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
  type WsServerEvent,
} from "@krikbuzz/shared";
import { env } from "./env.js";
import { closeDbPool, db } from "./db/index.js";
import { createAdvisoryLock } from "./db/advisoryLock.js";
import { runStartupMigrations } from "./db/migrate.js";
import { createRedisClients } from "./redis/index.js";
import { createAuthMiddleware, createAuthRouter } from "./modules/auth/routes.js";
import { createPgUserStore } from "./modules/auth/store.js";
import {
  createDemoSimulatorLoop,
  createSimulatorService,
} from "./modules/engine/simulator.js";
import { createMatchesRouter } from "./modules/matches/routes.js";
import {
  createPredictionsRouter,
  invalidateLeaderboardCache,
} from "./modules/predictions/routes.js";
import { createPgPredictionStore } from "./modules/predictions/service.js";
import { createChatRouter } from "./modules/chat/routes.js";
import { createPgChatStore } from "./modules/chat/store.js";
import {
  createInMemoryChatRateLimiter,
  createRedisChatRateLimiter,
} from "./modules/chat/rateLimit.js";
import { createGeminiClient } from "./modules/ai/gemini.js";
import {
  createPgCommentaryStore,
  upgradeBallCommentary,
} from "./modules/ai/commentary.js";
import {
  createPgInningsSummaryStore,
  generateAndPersistInningsSummary,
} from "./modules/ai/summary.js";
import { createRedisAskIntentCache } from "./modules/ai/ask.js";
import {
  asClusterCountRedis,
  getClusterViewerCount,
  publishLocalViewerCount,
  removeLocalViewerCount,
} from "./modules/ai/grounding.js";
import {
  createAiRouter,
  createPgAskDataProvider,
} from "./modules/ai/routes.js";
import { createPushRouter } from "./modules/push/routes.js";
import { createDemoRouter } from "./modules/demo/routes.js";
import {
  broadcastWicketPush,
  createPgPushSubscriptionStore,
  createWebPushSender,
} from "./modules/push/service.js";
import { createPgBallHistoryStore, WsHub } from "./ws/hub.js";
import { attachWebSocketServer, type AttachedWsServer } from "./ws/index.js";

export interface AppMountOptions {
  instanceId?: string;
  authRouter?: Router;
  matchesRouter?: Router;
  predictionsRouter?: Router;
  chatRouter?: Router;
  aiRouter?: Router;
  pushRouter?: Router;
  demoRouter?: Router;
  hub?: WsHub;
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
  app.set("trust proxy", 1);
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
  if (opts.predictionsRouter) {
    app.use("/api/matches", opts.predictionsRouter);
  }
  if (opts.chatRouter) {
    app.use("/api/matches", opts.chatRouter);
  }
  if (opts.aiRouter) {
    app.use("/api/matches", opts.aiRouter);
  }
  if (opts.pushRouter) {
    app.use("/api/push", opts.pushRouter);
  }
  if (opts.demoRouter) {
    app.use("/api/demo", opts.demoRouter);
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
  const hub =
    typeof instanceIdOrOptions === "string" ? undefined : instanceIdOrOptions.hub;
  const app = createApp(instanceIdOrOptions);
  const server = createServer(app);
  const wsServer = attachWebSocketServer(server, instanceId, hub);
  return { app, server, wsServer };
}

async function startServer(): Promise<void> {
  if (env.AUTO_MIGRATE && env.DATABASE_URL) {
    try {
      const mig = await runStartupMigrations({ databaseUrl: env.DATABASE_URL });
      if (mig.applied.length > 0) {
        console.log(`[migrate] applied: ${mig.applied.join(", ")}`);
      }
    } catch (err) {
      console.error(
        "[migrate] startup migration failed:",
        err instanceof Error ? err.message : err,
      );
      process.exit(1);
    }
  }

  const redis = createRedisClients(env.REDIS_URL);
  const advisoryLock = createAdvisoryLock(env.DATABASE_URL);
  const hub = new WsHub({
    instanceId: env.INSTANCE_ID,
    historyStore: createPgBallHistoryStore(db),
    onLeaderboardUpdate: (matchId) => {
      invalidateLeaderboardCache(matchId);
    },
  });

  // Warm the 1,000-ball ring from PostgreSQL before accepting WebSocket upgrades.
  try {
    await hub.warmUp();
  } catch (err) {
    console.warn(
      "[ws-hub] initial ring warm-up failed:",
      err instanceof Error ? err.message : err,
    );
  }

  try {
    await redis.redisPub.connect();
  } catch (err) {
    console.warn(
      "[redis] redisPub initial connect failed:",
      err instanceof Error ? err.message : err,
    );
  }

  try {
    await redis.redisSub.connect();
    await hub.attachRedisSubscriber(redis.redisSub);
  } catch (err) {
    console.warn(
      "[redis] redisSub initial connect/psubscribe failed:",
      err instanceof Error ? err.message : err,
    );
  }

  const userStore = createPgUserStore(db);
  const { requireAuth, requireAdmin } = createAuthMiddleware(env.JWT_SECRET, {
    resolveUser: async (userId) => {
      if (!userStore.findById) return null;
      const u = await userStore.findById(userId);
      return u ? { id: u.id, role: u.role, name: u.name, email: u.email } : null;
    },
  });
  const authRouter = createAuthRouter(userStore, {
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
    signupRateLimitMax: env.SIGNUP_RATE_LIMIT_MAX,
    signupRateLimitWindowMs: env.SIGNUP_RATE_LIMIT_WINDOW_MS,
  });

  const publishEvent = async (
    matchId: string,
    event: WsServerEvent | (Record<string, unknown> & { type: string }),
  ) => {
    if (event.type === "leaderboard_update") {
      invalidateLeaderboardCache(matchId);
    }
    if (redis.redisPub.status === "ready") {
      await redis.redisPub.publish(
        `match:${matchId}:events`,
        JSON.stringify(event),
      );
    } else {
      // Local fallback keeps single-node dev working if Redis is temporarily down.
      await hub.handlePubSubEvent(matchId, event);
    }
  };

  const gemini = createGeminiClient({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
    fallbacks: env.GEMINI_MODEL_FALLBACKS,
  });

  const commentaryStore = createPgCommentaryStore(db);
  const summaryStore = createPgInningsSummaryStore(db);
  const askDataProvider = createPgAskDataProvider(db);
  const pushStore = createPgPushSubscriptionStore(db);
  const pushSender = createWebPushSender({
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  });

  const { bowlNextDelivery } = createSimulatorService(db, publishEvent, {
    onBallBroadcast: ({
      matchId,
      teamA,
      teamB,
      target,
      maxOvers,
      ball,
      scorecard,
      inningsEnded,
      previousInningsBalls,
    }) => {
      // NEVER await LLM calls on the ball broadcast path.
      // Cross-instance auto-idle guard: check cluster-wide WS viewer count in Redis
      // so fans connected solely to the standby instance still get AI commentary.
      const clusterRedis = asClusterCountRedis(redis.redisPub);
      void getClusterViewerCount(clusterRedis, hub.getTotalClientCount())
        .then((viewerCount) => {
          if (viewerCount <= 0) return;
          return upgradeBallCommentary(ball, {
            store: commentaryStore,
            gemini,
            publishEvent,
          });
        })
        .catch((err) => {
          console.warn(
            "[ai-commentary] async upgrade failed:",
            err instanceof Error ? err.message : err,
          );
        });

      // Dispatch wicket push on whichever instance records the wicket
      // (including admin-bowled wickets on a standby instance).
      if (ball.isWicket && pushSender.enabled) {
        void broadcastWicketPush({
          ball,
          scoreLabel: `${scorecard.totalRuns}/${scorecard.wickets} (${scorecard.overs})`,
          sender: pushSender,
          store: pushStore,
        }).catch((err) => {
          console.warn(
            "[web-push] wicket broadcast failed:",
            err instanceof Error ? err.message : err,
          );
        });
      }

      if (inningsEnded) {
        const teamName = ball.innings === 1 ? teamA : teamB;
        void generateAndPersistInningsSummary({
          matchId,
          cycle: ball.cycle,
          innings: ball.innings,
          teamName,
          maxOvers,
          target: ball.innings === 2 ? target : null,
          inningsBalls: previousInningsBalls,
          store: summaryStore,
          gemini,
          publishEvent,
        }).catch((err) => {
          console.warn(
            "[ai-summary] async generation failed:",
            err instanceof Error ? err.message : err,
          );
        });
      }
    },
  });

  const matchesRouter = createMatchesRouter({
    db,
    bowlNextDelivery,
    requireAuth,
    requireAdmin,
  });

  const predictionsRouter = createPredictionsRouter({
    store: createPgPredictionStore(db),
    requireAuth,
    jwtSecret: env.JWT_SECRET,
  });

  const chatRouter = createChatRouter({
    store: createPgChatStore(db),
    rateLimiter: createRedisChatRateLimiter(redis.redisPub),
    fallbackRateLimiter: createInMemoryChatRateLimiter(),
    gemini,
    requireAuth,
    publishEvent,
  });

  const aiRouter = createAiRouter({
    askDataProvider,
    summaryStore,
    gemini,
    intentCache: createRedisAskIntentCache(redis.redisPub),
  });

  const pushRouter = createPushRouter({
    store: pushStore,
    sender: pushSender,
    requireAuth,
  });

  // Shared Redis-backed pause state so `app-1` and `app-2` behind Caddy
  // always honor Pause/Start Demo regardless of which instance handles the click.
  // Defaults to running (`false`) on a fresh boot.
  let localDemoPausedFallback = false;
  const demoPauseStore = {
    async getPaused(): Promise<boolean> {
      if (redis.redisPub.status === "ready") {
        try {
          const val = await redis.redisPub.get("demo:manual_paused");
          return val === "1";
        } catch {
          return localDemoPausedFallback;
        }
      }
      return localDemoPausedFallback;
    },
    async setPaused(paused: boolean): Promise<void> {
      localDemoPausedFallback = paused;
      if (redis.redisPub.status === "ready") {
        try {
          await redis.redisPub.set("demo:manual_paused", paused ? "1" : "0");
        } catch {
          // Keep in-memory fallback updated if Redis temporarily drops.
        }
      }
    },
  };

  const simulatorLoop = createDemoSimulatorLoop({
    lock: advisoryLock,
    bowl: (matchId) => bowlNextDelivery(matchId),
    pauseStore: demoPauseStore,
    matchId: "demo",
    tickMs: env.SIMULATOR_TICK_MS,
  });

  const demoRouter = createDemoRouter(simulatorLoop, {
    requireAuth,
    requireAdmin,
  });

  const { server, wsServer } = createHttpAndWsServer({
    instanceId: env.INSTANCE_ID,
    authRouter,
    matchesRouter,
    predictionsRouter,
    chatRouter,
    aiRouter,
    pushRouter,
    demoRouter,
    hub,
  });

  hub.startReconciliation();

  const clusterCountRedis = asClusterCountRedis(redis.redisPub);
  const viewerHeartbeat = setInterval(() => {
    void publishLocalViewerCount(
      clusterCountRedis,
      env.INSTANCE_ID,
      hub.getTotalClientCount(),
    );
  }, 5_000);
  viewerHeartbeat.unref();

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(
      `[krikbuzz-server] instance=${env.INSTANCE_ID} listening on :${env.PORT}`,
    );
    void publishLocalViewerCount(
      clusterCountRedis,
      env.INSTANCE_ID,
      hub.getTotalClientCount(),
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
    clearInterval(viewerHeartbeat);
    simulatorLoop.stop();
    void Promise.allSettled([
      removeLocalViewerCount(clusterCountRedis, env.INSTANCE_ID),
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
  void startServer();
}
