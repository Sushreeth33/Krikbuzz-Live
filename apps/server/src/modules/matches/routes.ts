import { Router, type NextFunction, type RequestHandler, type Response } from "express";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import {
  computeScorecard,
  simulateBallOverrideSchema,
  type BallRecord,
  type ExtraType,
  type FirstInningsScore,
  type MatchRecord,
  type SimulateBallOverride,
} from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import { balls, inningsSummaries, matches } from "../../db/schema.js";
import { getMatchMetadata } from "../engine/scripts.js";
import {
  InvalidSimulationInputError,
  MatchNotFoundError,
  mapBallRow,
  type BowlResult,
} from "../engine/simulator.js";
import type { AuthenticatedRequest } from "../auth/routes.js";

const DEFAULT_BALLS_PAGE_SIZE = 1000;
const MAX_BALLS_PAGE_SIZE = 5000;

function mapMatchRow(row: typeof matches.$inferSelect): MatchRecord {
  return {
    id: row.id,
    teamA: row.teamA,
    teamB: row.teamB,
    status: row.status === "completed" ? "completed" : "live",
    cycle: row.cycle,
    currentInnings: row.currentInnings === 2 ? 2 : 1,
    currentOver: row.currentOver,
    currentLegalBall: row.currentLegalBall,
    latestSeq: row.latestSeq,
    maxOvers: row.maxOvers,
    target: row.target,
    openCycle: row.openCycle,
    openInnings: row.openInnings === 2 ? 2 : 1,
    openOver: row.openOver,
  };
}

export interface MatchesRouterDeps {
  db: AppDatabase;
  bowlNextDelivery: (
    matchId: string,
    override?: SimulateBallOverride,
  ) => Promise<BowlResult>;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createMatchesRouter(deps: MatchesRouterDeps): Router {
  const router = Router();
  const { db, bowlNextDelivery, requireAuth, requireAdmin } = deps;

  router.get("/", async (_req, res: Response, next: NextFunction) => {
    try {
      const matchRows = await db.select().from(matches).orderBy(asc(matches.id));

      const results = await Promise.all(
        matchRows.map(async (row) => {
          const inningsBalls = await db
            .select()
            .from(balls)
            .where(
              and(
                eq(balls.matchId, row.id),
                eq(balls.cycle, row.cycle),
                eq(balls.innings, row.currentInnings),
              ),
            )
            .orderBy(asc(balls.seq));

          const scorecard = computeScorecard(
            inningsBalls.map((b) => ({
              seq: b.seq,
              innings: b.innings,
              overNumber: b.overNumber,
              ballInOver: b.ballInOver,
              isLegal: b.isLegal,
              runsBat: b.runsBat,
              extras: b.extras,
              extraType: (b.extraType as ExtraType | null) ?? null,
              isWicket: b.isWicket,
              wicketType: b.wicketType,
              playerOut: b.playerOut,
              striker: b.striker,
              nonStriker: b.nonStriker,
              bowler: b.bowler,
            })),
            { maxOvers: row.maxOvers, target: row.target },
          );

          return {
            ...mapMatchRow(row),
            lastSeq: row.latestSeq,
            scorecard,
            openWindow: {
              cycle: row.openCycle,
              innings: row.openInnings === 2 ? 2 : 1,
              over: row.openOver,
            },
          };
        }),
      );

      res.status(200).json({ matches: results });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res: Response, next: NextFunction) => {
    try {
      const matchId = req.params.id ?? "";
      const [row] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);

      if (!row) {
        res.status(404).json({ error: `Match "${matchId}" not found` });
        return;
      }

      const [inningsBalls, summaryRows, firstInningsBallRows] = await Promise.all([
        db
          .select()
          .from(balls)
          .where(
            and(
              eq(balls.matchId, row.id),
              eq(balls.cycle, row.cycle),
              eq(balls.innings, row.currentInnings),
            ),
          )
          .orderBy(asc(balls.seq)),
        db
          .select()
          .from(inningsSummaries)
          .where(
            and(
              eq(inningsSummaries.matchId, row.id),
              eq(inningsSummaries.cycle, row.cycle),
            ),
          )
          .orderBy(desc(inningsSummaries.innings)),
        row.currentInnings === 2
          ? db
              .select()
              .from(balls)
              .where(
                and(
                  eq(balls.matchId, row.id),
                  eq(balls.cycle, row.cycle),
                  eq(balls.innings, 1),
                ),
              )
              .orderBy(asc(balls.seq))
          : Promise.resolve([]),
      ]);

      const mappedBalls: BallRecord[] = inningsBalls.map(mapBallRow);
      const scorecard = computeScorecard(mappedBalls, {
        maxOvers: row.maxOvers,
        target: row.target,
      });

      let firstInningsScore: FirstInningsScore | null = null;
      if (row.currentInnings === 2 && firstInningsBallRows.length > 0) {
        const firstSc = computeScorecard(firstInningsBallRows.map(mapBallRow), {
          maxOvers: row.maxOvers,
          target: null,
        });
        firstInningsScore = {
          totalRuns: firstSc.totalRuns,
          wickets: firstSc.wickets,
          overs: firstSc.overs,
        };
      }

      const meta = getMatchMetadata(row.id, row.teamA, row.teamB, row.cycle);

      res.status(200).json({
        match: mapMatchRow(row),
        cycle: row.cycle,
        lastSeq: row.latestSeq,
        scorecard,
        firstInningsScore,
        recentBalls: mappedBalls,
        openWindow: {
          cycle: row.openCycle,
          innings: row.openInnings === 2 ? 2 : 1,
          over: row.openOver,
        },
        latestInningsSummary: summaryRows[0] ?? null,
        inningsSummaries: summaryRows,
        toss: meta.toss,
        venue: meta.venue,
        pitchNote: meta.pitchNote,
        squads: meta.squads,
        bench: {
          teamA: meta.squads.benchA ?? [],
          teamB: meta.squads.benchB ?? [],
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/balls", async (req, res: Response, next: NextFunction) => {
    try {
      const matchId = req.params.id ?? "";
      const [match] = await db
        .select({ id: matches.id, latestSeq: matches.latestSeq })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);

      if (!match) {
        res.status(404).json({ error: `Match "${matchId}" not found` });
        return;
      }

      const rawSince = Number(req.query.since ?? 0);
      if (!Number.isFinite(rawSince) || rawSince < 0 || !Number.isInteger(rawSince)) {
        res.status(400).json({ error: "`since` must be a non-negative integer" });
        return;
      }

      const rawLimit = Number(req.query.limit ?? DEFAULT_BALLS_PAGE_SIZE);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_BALLS_PAGE_SIZE)
        : DEFAULT_BALLS_PAGE_SIZE;

      const rows = await db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, matchId), gt(balls.seq, rawSince)))
        .orderBy(asc(balls.seq))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const mapped = pageRows.map(mapBallRow);
      const nextSince =
        mapped.length > 0 ? mapped[mapped.length - 1]!.seq : rawSince;

      res.status(200).json({
        balls: mapped,
        hasMore,
        nextSince,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:id/simulate",
    requireAuth,
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const rawId = req.params.id;
        const matchId = Array.isArray(rawId) ? rawId[0] ?? "" : rawId ?? "";
        const parsed = simulateBallOverrideSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: "Invalid simulate payload",
            details: parsed.error.flatten().fieldErrors,
          });
          return;
        }

        const result = await bowlNextDelivery(matchId, parsed.data);
        res.status(201).json(result);
      } catch (err) {
        if (err instanceof InvalidSimulationInputError) {
          res.status(400).json({ error: err.message });
          return;
        }
        if (err instanceof MatchNotFoundError) {
          res.status(404).json({ error: err.message });
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
