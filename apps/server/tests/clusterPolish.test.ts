import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/index.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import {
  createPredictionsRouter,
  invalidateLeaderboardCache,
} from "../src/modules/predictions/routes.js";
import {
  CLUSTER_WS_CLIENTS_HASH,
  getClusterViewerCount,
  publishLocalViewerCount,
  removeLocalViewerCount,
  type ClusterCountRedisLike,
} from "../src/modules/ai/grounding.js";
import { WsHub } from "../src/ws/hub.js";

describe("Cross-instance leaderboard invalidation & ws:clients hash", () => {
  it("invalidates leaderboard cache when leaderboard_update arrives via hub Pub/Sub", async () => {
    invalidateLeaderboardCache();
    let callCount = 0;
    const secret = "cluster-lb-invalidation-secret-12345";
    const { requireAuth } = createAuthMiddleware(secret);

    const app = createApp({
      predictionsRouter: createPredictionsRouter({
        store: {
          matchExists: async () => true,
          createWithShareLock: vi.fn(),
          listByUser: vi.fn(),
          getLeaderboard: async () => {
            callCount += 1;
            return {
              entries: [
                {
                  rank: 1,
                  userId: "u-1",
                  userName: "Fan One",
                  totalPoints: callCount * 10,
                  predictionsCount: callCount,
                },
              ],
              viewerRank: null,
            };
          },
        },
        requireAuth,
        jwtSecret: secret,
      }),
    });

    const hub = new WsHub({
      instanceId: "app-2",
      historyStore: {
        listMatchIds: async () => ["demo"],
        getLatestSeq: async () => 0,
        getLatestBalls: async () => [],
        getBallsRange: async () => [],
        getBallsPage: async () => [],
      },
      onLeaderboardUpdate: (matchId) => {
        invalidateLeaderboardCache(matchId);
      },
    });

    const r1 = await request(app).get("/api/matches/demo/leaderboard");
    expect(r1.status).toBe(200);
    expect(r1.body.leaderboard[0].totalPoints).toBe(10);

    // Cached read hits memory (callCount stays 1)
    const r2 = await request(app).get("/api/matches/demo/leaderboard");
    expect(r2.body.leaderboard[0].totalPoints).toBe(10);
    expect(callCount).toBe(1);

    // Incoming Redis Pub/Sub leaderboard_update on standby hub invalidates cache
    await hub.handlePubSubEvent("demo", { type: "leaderboard_update" });

    const r3 = await request(app).get("/api/matches/demo/leaderboard");
    expect(r3.status).toBe(200);
    expect(r3.body.leaderboard[0].totalPoints).toBe(20);
    expect(callCount).toBe(2);
    hub.close();
  });

  it("publishes, sums, expires, and removes instance viewer counts in a single Redis hash without KEYS", async () => {
    const hash = new Map<string, string>();
    const redis: ClusterCountRedisLike = {
      status: "ready",
      async hset(_key, field, value) {
        hash.set(field, value);
        return 1;
      },
      async hdel(_key, ...fields) {
        let removed = 0;
        for (const f of fields) {
          if (hash.delete(f)) removed += 1;
        }
        return removed;
      },
      async hgetall(key) {
        expect(key).toBe(CLUSTER_WS_CLIENTS_HASH);
        return Object.fromEntries(hash.entries());
      },
    };

    const t0 = 2_000_000;
    await publishLocalViewerCount(redis, "app-1", 4, t0);
    await publishLocalViewerCount(redis, "app-2", 6, t0 + 1_000);
    await publishLocalViewerCount(redis, "dead-node", 99, t0 - 20_000);

    const total = await getClusterViewerCount(redis, 0, {
      nowMs: t0 + 2_000,
      ttlSeconds: 15,
    });
    expect(total).toBe(10);
    expect(hash.has("dead-node")).toBe(false);

    await removeLocalViewerCount(redis, "app-1");
    expect(hash.has("app-1")).toBe(false);
    expect(
      await getClusterViewerCount(redis, 0, { nowMs: t0 + 2_000, ttlSeconds: 15 }),
    ).toBe(6);
  });
});
