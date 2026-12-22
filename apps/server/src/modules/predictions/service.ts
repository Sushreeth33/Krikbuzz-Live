import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import {
  scorePrediction,
  type PredictionBucket,
  type WsLeaderboardUpdateEvent,
} from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { matches, predictions, users } from "../../db/schema.js";

export class PredictionConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PredictionConflictError";
  }
}

export class PredictionMatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match "${matchId}" not found`);
    this.name = "PredictionMatchNotFoundError";
  }
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  innings: 1 | 2;
  overNumber: number;
  bucket: PredictionBucket;
  pointsAwarded: number | null;
  isVoid: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  scoredCount: number;
  exactCount: number;
}

export interface MatchLockState {
  id: string;
  cycle: number;
  currentInnings: 1 | 2;
  currentOver: number;
  currentLegalBall: number;
  maxOvers: number;
  openCycle: number;
  openInnings: 1 | 2;
  openOver: number;
}

/**
 * Pure prediction window resolver.
 * Accepts any unstarted future over in the current innings (`open.over <= over <= maxOvers`),
 * and during the final over of a cycle maps `{ innings: 1, over: 1 }` (and up to maxOvers)
 * to `cycle + 1`. Started/past or out-of-range overs throw PredictionConflictError (HTTP 409).
 */
export function resolvePredictionCycle(
  match: MatchLockState,
  reqInnings: 1 | 2,
  reqOver: number,
): number {
  if (reqOver < 1 || reqOver > match.maxOvers) {
    throw new PredictionConflictError(
      `Over must be between 1 and ${match.maxOvers}`,
    );
  }

  // Exact match on the currently open innings window.
  if (reqInnings === match.openInnings && reqOver >= match.openOver) {
    return match.openCycle;
  }

  // During innings 1, fans may also predict innings 2 overs ahead of time in the same cycle.
  if (match.currentInnings === 1 && reqInnings === 2) {
    return match.cycle;
  }

  // During the final over of a cycle (innings 2, over === maxOvers),
  // allow predicting innings 1 overs for cycle + 1.
  if (
    match.currentInnings === 2 &&
    match.currentOver === match.maxOvers &&
    reqInnings === 1
  ) {
    return match.cycle + 1;
  }

  throw new PredictionConflictError(
    `Prediction window closed for innings ${reqInnings}, over ${reqOver}`,
  );
}

function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: string; cause?: { code?: string } }).code;
  const causeCode = (err as { cause?: { code?: string } }).cause?.code;
  return code === "23505" || causeCode === "23505";
}

function mapPredictionRow(
  row: typeof predictions.$inferSelect,
): PredictionRecord {
  return {
    id: row.id,
    matchId: row.matchId,
    cycle: row.cycle,
    userId: row.userId,
    innings: row.innings === 2 ? 2 : 1,
    overNumber: row.overNumber,
    bucket: row.bucket as PredictionBucket,
    pointsAwarded: row.pointsAwarded,
    isVoid: row.isVoid,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface PredictionStore {
  createWithShareLock(params: {
    matchId: string;
    userId: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord>;
  listByUser(matchId: string, userId: string): Promise<PredictionRecord[]>;
  getLeaderboard(
    matchId: string,
    viewerUserId?: string,
  ): Promise<{
    entries: LeaderboardEntry[];
    viewerRank: LeaderboardEntry | null;
  }>;
}

export function createPgPredictionStore(db: AppDatabase): PredictionStore {
  return {
    async createWithShareLock(params): Promise<PredictionRecord> {
      try {
        return await db.transaction(async (tx) => {
          // FOR SHARE allows concurrent fans without blocking each other while
          // cleanly serializing against bowlNextDelivery()'s FOR UPDATE lock.
          const [match] = await tx
            .select()
            .from(matches)
            .where(eq(matches.id, params.matchId))
            .for("share");

          if (!match) {
            throw new PredictionMatchNotFoundError(params.matchId);
          }

          const targetCycle = resolvePredictionCycle(
            {
              id: match.id,
              cycle: match.cycle,
              currentInnings: match.currentInnings === 2 ? 2 : 1,
              currentOver: match.currentOver,
              currentLegalBall: match.currentLegalBall,
              maxOvers: match.maxOvers,
              openCycle: match.openCycle,
              openInnings: match.openInnings === 2 ? 2 : 1,
              openOver: match.openOver,
            },
            params.innings,
            params.over,
          );

          const [inserted] = await tx
            .insert(predictions)
            .values({
              matchId: params.matchId,
              cycle: targetCycle,
              userId: params.userId,
              innings: params.innings,
              overNumber: params.over,
              bucket: params.bucket,
              pointsAwarded: null,
              isVoid: false,
            })
            .returning();

          if (!inserted) {
            throw new Error("Failed to insert prediction");
          }

          return mapPredictionRow(inserted);
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new PredictionConflictError(
            "You already submitted a prediction for this over",
          );
        }
        throw err;
      }
    },

    async listByUser(
      matchId: string,
      userId: string,
    ): Promise<PredictionRecord[]> {
      const rows = await db
        .select()
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, matchId),
            eq(predictions.userId, userId),
          ),
        )
        .orderBy(
          desc(predictions.cycle),
          desc(predictions.innings),
          asc(predictions.overNumber),
        );
      return rows.map(mapPredictionRow);
    },

    async getLeaderboard(matchId: string, viewerUserId?: string) {
      const rows = await db
        .select({
          userId: predictions.userId,
          userName: users.name,
          totalPoints: sql<number>`COALESCE(SUM(${predictions.pointsAwarded}), 0)::int`,
          scoredCount: sql<number>`COUNT(${predictions.pointsAwarded})::int`,
          exactCount: sql<number>`COUNT(*) FILTER (WHERE ${predictions.pointsAwarded} = 10)::int`,
        })
        .from(predictions)
        .innerJoin(users, eq(predictions.userId, users.id))
        .where(
          and(
            eq(predictions.matchId, matchId),
            eq(predictions.isVoid, false),
          ),
        )
        .groupBy(predictions.userId, users.name)
        .orderBy(
          desc(sql`COALESCE(SUM(${predictions.pointsAwarded}), 0)`),
          desc(sql`COUNT(*) FILTER (WHERE ${predictions.pointsAwarded} = 10)`),
          asc(users.name),
        );

      const ranked: LeaderboardEntry[] = rows.map((row, idx) => ({
        rank: idx + 1,
        userId: row.userId,
        userName: row.userName,
        totalPoints: Number(row.totalPoints),
        scoredCount: Number(row.scoredCount),
        exactCount: Number(row.exactCount),
      }));

      const viewerRank = viewerUserId
        ? ranked.find((entry) => entry.userId === viewerUserId) ?? null
        : null;

      return {
        entries: ranked.slice(0, 50),
        viewerRank,
      };
    },
  };
}

/**
 * Settles predictions inside the caller's transaction (called by bowlNextDelivery):
 * - Scores the completed (or partial, if innings ended early) over: 10 / 3 / 0.
 * - If innings ended early, voids all predictions for unstarted overs (> currentOver).
 */
export async function settleOverPredictionsInTx(
  tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0],
  params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    overNumber: number;
    actualRuns: number;
    inningsEnded: boolean;
    partial: boolean;
  },
): Promise<{
  scoredCount: number;
  voidedCount: number;
  event: WsLeaderboardUpdateEvent | null;
}> {
  const pending = await tx
    .select()
    .from(predictions)
    .where(
      and(
        eq(predictions.matchId, params.matchId),
        eq(predictions.cycle, params.cycle),
        eq(predictions.innings, params.innings),
        eq(predictions.overNumber, params.overNumber),
        eq(predictions.isVoid, false),
        isNull(predictions.pointsAwarded),
      ),
    );

  for (const row of pending) {
    const points = scorePrediction(
      row.bucket as PredictionBucket,
      params.actualRuns,
    );
    await tx
      .update(predictions)
      .set({ pointsAwarded: points })
      .where(eq(predictions.id, row.id));
  }

  let voidedCount = 0;
  if (params.inningsEnded) {
    const voided = await tx
      .update(predictions)
      .set({ isVoid: true, pointsAwarded: 0 })
      .where(
        and(
          eq(predictions.matchId, params.matchId),
          eq(predictions.cycle, params.cycle),
          eq(predictions.innings, params.innings),
          gt(predictions.overNumber, params.overNumber),
          eq(predictions.isVoid, false),
          isNull(predictions.pointsAwarded),
        ),
      )
      .returning({ id: predictions.id });
    voidedCount = voided.length;
  }

  const bucket =
    params.actualRuns <= 5
      ? "0-5"
      : params.actualRuns <= 10
        ? "6-10"
        : "11+";

  const event: WsLeaderboardUpdateEvent | null =
    pending.length > 0 || voidedCount > 0
      ? {
          type: "leaderboard_update",
          matchId: params.matchId,
          settledOver: {
            cycle: params.cycle,
            innings: params.innings,
            overNumber: params.overNumber,
            actualRuns: params.actualRuns,
            bucket,
            partial: params.partial,
          },
        }
      : null;

  return {
    scoredCount: pending.length,
    voidedCount,
    event,
  };
}
