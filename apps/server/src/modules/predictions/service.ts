import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type {
  PredictionBucket,
  WsLeaderboardUpdateEvent,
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
 * Pure strict next-open-over prediction window resolver.
 * Accepts ONLY the single next unstarted over (`match.openInnings`, `match.openOver`).
 * Rejects past, in-progress, or distant future overs with PredictionConflictError.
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

  if (reqInnings === match.openInnings && reqOver === match.openOver) {
    return match.openCycle;
  }

  throw new PredictionConflictError(
    `Predictions are only accepted for the next open over (Innings ${match.openInnings}, Over ${match.openOver})`,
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
  matchExists?(matchId: string): Promise<boolean>;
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
    async matchExists(matchId: string): Promise<boolean> {
      const [row] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      return Boolean(row);
    },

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
  const bucket =
    params.actualRuns <= 5
      ? "0-5"
      : params.actualRuns <= 10
        ? "6-10"
        : "11+";

  const adjacentBuckets =
    bucket === "0-5"
      ? ["6-10"]
      : bucket === "6-10"
        ? ["0-5", "11+"]
        : ["6-10"];

  // Single set-based SQL UPDATE using CASE so settling many predictions
  // never stalls the ball write transaction with N round-trips.
  const adjacentListSql = sql.join(
    adjacentBuckets.map((b) => sql`${b}`),
    sql`, `,
  );

  const scoredRows = await tx
    .update(predictions)
    .set({
      pointsAwarded: sql<number>`CASE
        WHEN ${predictions.bucket} = ${bucket} THEN 10
        WHEN ${predictions.bucket} IN (${adjacentListSql}) THEN 3
        ELSE 0
      END`,
    })
    .where(
      and(
        eq(predictions.matchId, params.matchId),
        eq(predictions.cycle, params.cycle),
        eq(predictions.innings, params.innings),
        eq(predictions.overNumber, params.overNumber),
        eq(predictions.isVoid, false),
        isNull(predictions.pointsAwarded),
      ),
    )
    .returning({ id: predictions.id });

  const scoredCount = scoredRows.length;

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

  const event: WsLeaderboardUpdateEvent | null =
    scoredCount > 0 || voidedCount > 0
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
    scoredCount,
    voidedCount,
    event,
  };
}
