import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import request from "supertest";
import { scorePrediction, type PredictionBucket } from "@krikbuzz/shared";
import { createApp } from "../src/index.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { createPredictionsRouter } from "../src/modules/predictions/routes.js";
import {
  PredictionConflictError,
  resolvePredictionCycle,
  type LeaderboardEntry,
  type MatchLockState,
  type PredictionRecord,
  type PredictionStore,
} from "../src/modules/predictions/service.js";

const JWT_SECRET = "predictions-test-secret-0123456789";

function createInMemoryPredictionEnv() {
  let matchState: MatchLockState = {
    id: "demo",
    cycle: 1,
    currentInnings: 1,
    currentOver: 1,
    currentLegalBall: 1,
    maxOvers: 5,
    openCycle: 1,
    openInnings: 1,
    openOver: 2,
  };

  const rows: PredictionRecord[] = [];
  const names = new Map<string, string>();

  const store: PredictionStore = {
    async createWithShareLock(params) {
      const cycle = resolvePredictionCycle(
        matchState,
        params.innings,
        params.over,
      );
      const duplicate = rows.find(
        (r) =>
          r.matchId === params.matchId &&
          r.cycle === cycle &&
          r.userId === params.userId &&
          r.innings === params.innings &&
          r.overNumber === params.over,
      );
      if (duplicate) {
        throw new PredictionConflictError(
          "You already submitted a prediction for this over",
        );
      }

      const created: PredictionRecord = {
        id: crypto.randomUUID(),
        matchId: params.matchId,
        cycle,
        userId: params.userId,
        innings: params.innings,
        overNumber: params.over,
        bucket: params.bucket,
        pointsAwarded: null,
        isVoid: false,
        createdAt: new Date().toISOString(),
      };
      rows.push(created);
      return created;
    },

    async listByUser(matchId, userId) {
      return rows.filter((r) => r.matchId === matchId && r.userId === userId);
    },

    async getLeaderboard(matchId, viewerUserId) {
      const totals = new Map<
        string,
        { totalPoints: number; scoredCount: number; exactCount: number }
      >();

      for (const row of rows) {
        if (row.matchId !== matchId || row.isVoid) continue;
        const curr = totals.get(row.userId) ?? {
          totalPoints: 0,
          scoredCount: 0,
          exactCount: 0,
        };
        if (row.pointsAwarded !== null) {
          curr.totalPoints += row.pointsAwarded;
          curr.scoredCount += 1;
          if (row.pointsAwarded === 10) {
            curr.exactCount += 1;
          }
        }
        totals.set(row.userId, curr);
      }

      const ranked: LeaderboardEntry[] = Array.from(totals.entries())
        .map(([userId, stat]) => ({
          rank: 0,
          userId,
          userName: names.get(userId) ?? "Fan",
          ...stat,
        }))
        .sort(
          (a, b) =>
            b.totalPoints - a.totalPoints ||
            b.exactCount - a.exactCount ||
            a.userName.localeCompare(b.userName),
        )
        .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

      return {
        entries: ranked.slice(0, 50),
        viewerRank: viewerUserId
          ? ranked.find((e) => e.userId === viewerUserId) ?? null
          : null,
      };
    },
  };

  function settleOver(params: {
    cycle: number;
    innings: 1 | 2;
    overNumber: number;
    actualRuns: number;
    inningsEnded: boolean;
  }) {
    for (const r of rows) {
      if (
        r.cycle === params.cycle &&
        r.innings === params.innings &&
        r.overNumber === params.overNumber &&
        !r.isVoid &&
        r.pointsAwarded === null
      ) {
        r.pointsAwarded = scorePrediction(r.bucket, params.actualRuns);
      } else if (
        params.inningsEnded &&
        r.cycle === params.cycle &&
        r.innings === params.innings &&
        r.overNumber > params.overNumber &&
        !r.isVoid &&
        r.pointsAwarded === null
      ) {
        r.isVoid = true;
        r.pointsAwarded = 0;
      }
    }
  }

  function makeUser(name: string) {
    const id = crypto.randomUUID();
    names.set(id, name);
    const token = signAuthToken(
      { id, email: `${name.toLowerCase()}@example.com`, name, role: "fan" },
      JWT_SECRET,
      "1h",
    );
    return { id, name, token };
  }

  const { requireAuth } = createAuthMiddleware(JWT_SECRET);
  const app = createApp({
    predictionsRouter: createPredictionsRouter({
      store,
      requireAuth,
      jwtSecret: JWT_SECRET,
    }),
  });

  return {
    app,
    rows,
    makeUser,
    settleOver,
    setMatchState: (next: Partial<MatchLockState>) => {
      matchState = { ...matchState, ...next };
    },
  };
}

describe("Milestone 4: Predictions Engine & Cumulative Leaderboard", () => {
  it("enforces over locking, rejects duplicates (409), and maps final-over cycle rollover", async () => {
    const { app, makeUser, setMatchState } = createInMemoryPredictionEnv();
    const fan = makeUser("Asha");

    // Started over (over 1 while openOver is 2) -> 409
    const locked = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(locked.status).toBe(409);

    // Future over 2 -> 201
    const ok = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: "6-10" });
    expect(ok.status).toBe(201);
    expect(ok.body.prediction.cycle).toBe(1);

    // Duplicate for same over -> 409
    const dup = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: "11+" });
    expect(dup.status).toBe(409);

    // During final over of cycle 1 (innings 2, over 5), innings 1 over 1 maps to cycle 2.
    setMatchState({
      cycle: 1,
      currentInnings: 2,
      currentOver: 5,
      openCycle: 2,
      openInnings: 1,
      openOver: 1,
    });
    const rollover = await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(rollover.status).toBe(201);
    expect(rollover.body.prediction.cycle).toBe(2);
  });

  it("handles 20 concurrent identical submissions with exactly 1 success and 19 x 409", async () => {
    const { app, makeUser } = createInMemoryPredictionEnv();
    const fan = makeUser("BurstFan");

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app)
          .post("/api/matches/demo/predictions")
          .set("Authorization", `Bearer ${fan.token}`)
          .send({ innings: 1, over: 3, bucket: "11+" as PredictionBucket }),
      ),
    );

    const created = results.filter((r) => r.status === 201).length;
    const conflicts = results.filter((r) => r.status === 409).length;
    expect(created).toBe(1);
    expect(conflicts).toBe(19);
  });

  it("scores partial overs, voids unstarted overs on early innings end, and computes cumulative leaderboard", async () => {
    const { app, makeUser, settleOver, setMatchState } =
      createInMemoryPredictionEnv();
    const alice = makeUser("Alice");
    const bob = makeUser("Bob");

    // Cycle 1, Innings 1: both predict over 2 and over 4
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ innings: 1, over: 2, bucket: "6-10" });
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({ innings: 1, over: 2, bucket: "0-5" });
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${alice.token}`)
      .send({ innings: 1, over: 4, bucket: "11+" });

    // Early innings end during over 2 with 8 runs (partial over -> bucket "6-10").
    // Alice: 10 pts exact; Bob: 3 pts adjacent; Alice's over 4 voided!
    settleOver({
      cycle: 1,
      innings: 1,
      overNumber: 2,
      actualRuns: 8,
      inningsEnded: true,
    });

    const aliceMine = await request(app)
      .get("/api/matches/demo/predictions/me")
      .set("Authorization", `Bearer ${alice.token}`);
    expect(aliceMine.status).toBe(200);
    const over2 = aliceMine.body.predictions.find(
      (p: PredictionRecord) => p.overNumber === 2,
    );
    const over4 = aliceMine.body.predictions.find(
      (p: PredictionRecord) => p.overNumber === 4,
    );
    expect(over2.pointsAwarded).toBe(10);
    expect(over4.isVoid).toBe(true);

    // Cycle 2 adds cumulative points on top of cycle 1.
    setMatchState({
      cycle: 2,
      currentInnings: 1,
      currentOver: 1,
      openCycle: 2,
      openInnings: 1,
      openOver: 2,
    });
    await request(app)
      .post("/api/matches/demo/predictions")
      .set("Authorization", `Bearer ${bob.token}`)
      .send({ innings: 1, over: 2, bucket: "11+" });
    settleOver({
      cycle: 2,
      innings: 1,
      overNumber: 2,
      actualRuns: 14,
      inningsEnded: false,
    });

    const lb = await request(app)
      .get("/api/matches/demo/leaderboard")
      .set("Authorization", `Bearer ${alice.token}`);
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard[0].userName).toBe("Bob");
    expect(lb.body.leaderboard[0].totalPoints).toBe(13); // 3 + 10 across cycles
    expect(lb.body.leaderboard[1].userName).toBe("Alice");
    expect(lb.body.leaderboard[1].totalPoints).toBe(10);
    expect(lb.body.viewerRank.userName).toBe("Alice");
    expect(lb.body.viewerRank.rank).toBe(2);
  });
});
