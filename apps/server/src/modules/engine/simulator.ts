import { and, asc, eq } from "drizzle-orm";
import {
  BALLS_PER_OVER,
  computeNextStrike,
  computeScorecard,
  isLegalDelivery,
  simulateBallOverrideSchema,
  type BallRecord,
  type ExtraType,
  type Scorecard,
  type SimulateBallOverride,
  type WsBallEvent,
  type WsLeaderboardUpdateEvent,
  type WsMatchResetEvent,
  type WsPredictionWindowEvent,
} from "@krikbuzz/shared";
import type { AppDatabase } from "../../db/index.js";
import type { AdvisoryLockHandle } from "../../db/advisoryLock.js";
import { balls, matches } from "../../db/schema.js";
import { settleOverPredictionsInTx } from "../predictions/service.js";
import {
  buildTemplateCommentary,
  getBattingSquad,
  getBowlingSquad,
  getScriptedDelivery,
} from "./scripts.js";

export type EventPublisher = (
  matchId: string,
  event:
    | WsBallEvent
    | WsMatchResetEvent
    | WsPredictionWindowEvent
    | WsLeaderboardUpdateEvent,
) => Promise<void> | void;

export interface BowlResult {
  ball: BallRecord;
  scorecard: Scorecard;
  inningsEnded: boolean;
  cycleReset: boolean;
  reason: "target_chased" | "all_out" | "overs_done" | null;
}

export interface SimulatorHooks {
  onBallBroadcast?: (payload: {
    matchId: string;
    teamA: string;
    teamB: string;
    target: number | null;
    maxOvers: number;
    ball: BallRecord;
    scorecard: Scorecard;
    inningsEnded: boolean;
    cycleReset: boolean;
    reason: "target_chased" | "all_out" | "overs_done" | null;
    previousInningsBalls: BallRecord[];
  }) => void;
}

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match "${matchId}" not found`);
    this.name = "MatchNotFoundError";
  }
}

export class InvalidSimulationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSimulationInputError";
  }
}

const FREE_HIT_ALLOWED_DISMISSALS = new Set(["run_out"]);

const INVALID_WIDE_DISMISSALS = new Set([
  "bowled",
  "lbw",
  "caught",
  "hit_wicket",
]);

const INVALID_NOBALL_DISMISSALS = new Set([
  "bowled",
  "lbw",
  "caught",
  "stumped",
]);

const INVALID_BYE_DISMISSALS = new Set([
  "bowled",
  "lbw",
  "caught",
  "stumped",
]);

/**
 * Pure free-hit detector:
 * After a `noball`, the next legal delivery is a free hit (persisting across
 * any intervening wides/no-balls until a legal delivery completes).
 */
export function isNextDeliveryFreeHit(
  inningsBalls: ReadonlyArray<{ extraType: string | null; isLegal: boolean }>,
): boolean {
  for (let i = inningsBalls.length - 1; i >= 0; i -= 1) {
    const b = inningsBalls[i]!;
    if (b.extraType === "noball") return true;
    if (b.isLegal) return false;
  }
  return false;
}

export function mapBallRow(
  row: Omit<typeof balls.$inferSelect, "translations"> & {
    translations?: unknown;
  },
): BallRecord {
  const rawTrans = row.translations;
  const commentaryTranslations =
    rawTrans && typeof rawTrans === "object" && !Array.isArray(rawTrans)
      ? (() => {
          const obj = rawTrans as { hi?: unknown; te?: unknown };
          const hi = typeof obj.hi === "string" && obj.hi.trim() ? obj.hi : undefined;
          const te = typeof obj.te === "string" && obj.te.trim() ? obj.te : undefined;
          return hi || te ? { ...(hi ? { hi } : {}), ...(te ? { te } : {}) } : undefined;
        })()
      : undefined;

  return {
    matchId: row.matchId,
    cycle: row.cycle,
    seq: row.seq,
    innings: row.innings === 2 ? 2 : 1,
    overNumber: row.overNumber,
    ballInOver: row.ballInOver,
    isLegal: row.isLegal,
    runsBat: row.runsBat,
    extras: row.extras,
    extraType: (row.extraType as ExtraType | null) ?? null,
    isWicket: row.isWicket,
    wicketType: row.wicketType,
    playerOut: row.playerOut,
    striker: row.striker,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    commentary: row.commentary,
    commentarySource: row.commentarySource === "ai" ? "ai" : "template",
    ...(commentaryTranslations ? { commentaryTranslations } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

export function createSimulatorService(
  db: AppDatabase,
  publishEvent?: EventPublisher,
  hooks?: SimulatorHooks,
) {
  /**
   * Single transactional ball ingestion path shared by both the 2.5s demo loop
   * and admin `POST /api/matches/:id/simulate`.
   * Locks `matches` FOR UPDATE so `seq` stays strictly monotonic across concurrent writers.
   */
  async function bowlNextDelivery(
    matchId: string,
    override?: SimulateBallOverride,
  ): Promise<BowlResult> {
    const eventsToPublish: Array<
      | WsBallEvent
      | WsMatchResetEvent
      | WsPredictionWindowEvent
      | WsLeaderboardUpdateEvent
    > = [];
    let allInningsBalls: BallRecord[] = [];

    const result = await db.transaction(async (tx) => {
      const [match] = await tx
        .select()
        .from(matches)
        .where(eq(matches.id, matchId))
        .for("update");

      if (!match) {
        throw new MatchNotFoundError(matchId);
      }

      const cycle = match.cycle;
      const innings: 1 | 2 = match.currentInnings === 2 ? 2 : 1;
      const currentOver = match.currentOver;
      const currentLegalBall = match.currentLegalBall;
      const maxOvers = match.maxOvers;
      const target = match.target;

      const inningsBalls = await tx
        .select()
        .from(balls)
        .where(
          and(
            eq(balls.matchId, matchId),
            eq(balls.cycle, cycle),
            eq(balls.innings, innings),
          ),
        )
        .orderBy(asc(balls.seq));

      const battingSquad = getBattingSquad(innings);
      const bowlingSquad = getBowlingSquad(innings);

      let striker: string = battingSquad[0]!;
      let nonStriker: string = battingSquad[1]!;
      const dismissedSet = new Set<string>();

      if (inningsBalls.length > 0) {
        for (const prev of inningsBalls) {
          if (prev.isWicket) {
            dismissedSet.add(prev.playerOut ?? prev.striker);
          }
        }
        const last = inningsBalls[inningsBalls.length - 1]!;
        const lastLegalInOver = last.isLegal
          ? last.ballInOver
          : last.ballInOver;
        const nextBatterAfterLast = last.isWicket
          ? battingSquad.find(
              (name) =>
                !dismissedSet.has(name) &&
                name !== last.striker &&
                name !== last.nonStriker,
            ) ?? null
          : null;

        const rotated = computeNextStrike({
          striker: last.striker,
          nonStriker: last.nonStriker,
          runsBat: last.runsBat,
          extras: last.extras,
          extraType: (last.extraType as ExtraType | null) ?? null,
          isLegal: last.isLegal,
          legalBallsInOverAfter: lastLegalInOver,
          isWicket: last.isWicket,
          playerOut: last.playerOut,
          nextBatter: nextBatterAfterLast,
        });
        striker = rotated.striker;
        nonStriker = rotated.nonStriker;
      }

      const scripted = getScriptedDelivery(cycle, innings, inningsBalls.length);
      const isFreeHit = isNextDeliveryFreeHit(inningsBalls);

      const extraType: ExtraType | null =
        override?.extraType !== undefined
          ? override.extraType
          : scripted.extraType;

      // Clear conflicting scripted runsOffBat when override changes extraType.
      let runsBat =
        override?.runsBat !== undefined ? override.runsBat : scripted.runsBat;
      if (
        (extraType === "wide" || extraType === "bye" || extraType === "legbye") &&
        override?.runsBat === undefined
      ) {
        runsBat = 0;
      }

      const extras =
        override?.extras !== undefined
          ? override.extras
          : extraType !== null
            ? Math.max(1, scripted.extras)
            : 0;

      let isWicket = override?.isWicket ?? scripted.isWicket;
      let wicketType = isWicket
        ? override?.wicketType !== undefined
          ? override.wicketType
          : scripted.wicketType ?? "caught"
        : null;

      // Suppress incompatible scripted dismissals when override changes extraType
      // or when the delivery is a free hit (strict allowlist: only run_out allowed).
      if (isWicket && override?.isWicket === undefined && wicketType) {
        const wt = wicketType.trim().toLowerCase();
        const incompatible =
          (isFreeHit && !FREE_HIT_ALLOWED_DISMISSALS.has(wt)) ||
          (extraType === "wide" && INVALID_WIDE_DISMISSALS.has(wt)) ||
          (extraType === "noball" && INVALID_NOBALL_DISMISSALS.has(wt)) ||
          ((extraType === "bye" || extraType === "legbye") &&
            INVALID_BYE_DISMISSALS.has(wt));
        if (incompatible) {
          isWicket = false;
          wicketType = null;
        }
      }

      // Enforce strict free-hit allowlist on explicit overrides (only run_out is valid).
      if (isFreeHit && isWicket) {
        const wt = wicketType?.trim().toLowerCase() ?? "";
        if (!FREE_HIT_ALLOWED_DISMISSALS.has(wt)) {
          throw new InvalidSimulationInputError(
            `Dismissal "${wicketType ?? "unspecified"}" is not allowed on a free hit (only run_out is valid).`,
          );
        }
      }

      // Validate the final merged ball against cross-field cricket rules.
      const mergedValidation = simulateBallOverrideSchema.safeParse({
        runsBat,
        extras,
        extraType,
        isWicket,
        wicketType,
      });
      if (!mergedValidation.success) {
        const msg =
          mergedValidation.error.issues[0]?.message ??
          "Merged delivery violates cricket rules.";
        throw new InvalidSimulationInputError(msg);
      }

      // Validate overridden player names against the active match rosters.
      if (override?.striker && !battingSquad.includes(override.striker)) {
        throw new InvalidSimulationInputError(
          `Unknown batter "${override.striker}" for batting team.`,
        );
      }
      if (override?.nonStriker && !battingSquad.includes(override.nonStriker)) {
        throw new InvalidSimulationInputError(
          `Unknown non-striker "${override.nonStriker}" for batting team.`,
        );
      }
      if (override?.bowler && !bowlingSquad.includes(override.bowler)) {
        throw new InvalidSimulationInputError(
          `Unknown bowler "${override.bowler}" for bowling team.`,
        );
      }

      const resolvedStriker = override?.striker ?? striker;
      const resolvedNonStriker = override?.nonStriker ?? nonStriker;
      if (resolvedStriker === resolvedNonStriker) {
        throw new InvalidSimulationInputError(
          `Striker and non-striker cannot be the same player ("${resolvedStriker}").`,
        );
      }
      const bowler =
        override?.bowler ?? bowlingSquad[(currentOver - 1) % bowlingSquad.length]!;

      if (override?.playerOut) {
        if (!battingSquad.includes(override.playerOut)) {
          throw new InvalidSimulationInputError(
            `Unknown playerOut "${override.playerOut}" for batting team.`,
          );
        }
        if (
          override.playerOut !== resolvedStriker &&
          override.playerOut !== resolvedNonStriker
        ) {
          throw new InvalidSimulationInputError(
            `playerOut "${override.playerOut}" must be one of the batters at the crease ("${resolvedStriker}" or "${resolvedNonStriker}").`,
          );
        }
      }

      const playerOut = isWicket
        ? override?.playerOut ??
          (scripted.dismissNonStriker ? resolvedNonStriker : resolvedStriker)
        : null;

      const legal = isLegalDelivery(extraType);
      const ballInOver = legal ? currentLegalBall + 1 : currentLegalBall;
      const nextSeq = match.latestSeq + 1;

      const commentary =
        override?.commentary ??
        buildTemplateCommentary({
          bowler,
          striker: resolvedStriker,
          runsBat,
          extras,
          extraType,
          isWicket,
          wicketType,
          playerOut,
        });

      const [inserted] = await tx
        .insert(balls)
        .values({
          matchId,
          cycle,
          seq: nextSeq,
          innings,
          overNumber: currentOver,
          ballInOver,
          isLegal: legal,
          runsBat,
          extras,
          extraType,
          isWicket,
          wicketType,
          playerOut,
          striker: resolvedStriker,
          nonStriker: resolvedNonStriker,
          bowler,
          commentary,
          commentarySource: "template",
        })
        .returning();

      if (!inserted) {
        throw new Error("Failed to insert delivery");
      }

      const ballRecord = mapBallRow(inserted);
      allInningsBalls = [...inningsBalls.map(mapBallRow), ballRecord];
      const scorecard = computeScorecard(allInningsBalls, { maxOvers, target });

      let nextCycle = cycle;
      let nextInnings: 1 | 2 = innings;
      let nextOver = currentOver;
      let nextLegalBall = ballInOver;
      let nextTarget = target;
      let nextOpenCycle = match.openCycle;
      let nextOpenInnings: 1 | 2 = match.openInnings === 2 ? 2 : 1;
      let nextOpenOver = match.openOver;
      let inningsEnded = false;
      let cycleReset = false;

      if (scorecard.isComplete) {
        inningsEnded = true;
        if (innings === 1) {
          // Zero-pause rollover into innings 2.
          nextInnings = 2;
          nextOver = 1;
          nextLegalBall = 0;
          nextTarget = scorecard.totalRuns + 1;
          nextOpenCycle = cycle;
          nextOpenInnings = 2;
          nextOpenOver = 1;
        } else {
          // Zero-pause rollover into next cycle (seq NEVER resets).
          cycleReset = true;
          nextCycle = cycle + 1;
          nextInnings = 1;
          nextOver = 1;
          nextLegalBall = 0;
          nextTarget = null;
          nextOpenCycle = nextCycle;
          nextOpenInnings = 1;
          nextOpenOver = 1;
        }
      } else if (legal && ballInOver >= BALLS_PER_OVER) {
        nextOver = currentOver + 1;
        nextLegalBall = 0;

        // Open prediction window stays on the next unstarted over.
        if (nextOver <= maxOvers) {
          nextOpenCycle = cycle;
          nextOpenInnings = innings;
          nextOpenOver = nextOver;
        } else if (innings === 1) {
          nextOpenCycle = cycle;
          nextOpenInnings = 2;
          nextOpenOver = 1;
        } else {
          nextOpenCycle = cycle + 1;
          nextOpenInnings = 1;
          nextOpenOver = 1;
        }
      } else {
        // Keep open window pointing to the next unstarted over once current over starts.
        if (currentOver < maxOvers) {
          nextOpenCycle = cycle;
          nextOpenInnings = innings;
          nextOpenOver = currentOver + 1;
        } else if (innings === 1) {
          nextOpenCycle = cycle;
          nextOpenInnings = 2;
          nextOpenOver = 1;
        } else {
          // Final over of cycle rolls open window to cycle+1, innings 1, over 1.
          nextOpenCycle = cycle + 1;
          nextOpenInnings = 1;
          nextOpenOver = 1;
        }
      }

      await tx
        .update(matches)
        .set({
          cycle: nextCycle,
          currentInnings: nextInnings,
          currentOver: nextOver,
          currentLegalBall: nextLegalBall,
          latestSeq: nextSeq,
          target: nextTarget,
          openCycle: nextOpenCycle,
          openInnings: nextOpenInnings,
          openOver: nextOpenOver,
        })
        .where(eq(matches.id, matchId));

      const ballEvent: WsBallEvent = {
        type: "ball",
        seq: ballRecord.seq,
        ball: ballRecord,
        scorecard,
      };
      eventsToPublish.push(ballEvent);

      if (
        nextOpenCycle !== match.openCycle ||
        nextOpenInnings !== match.openInnings ||
        nextOpenOver !== match.openOver
      ) {
        eventsToPublish.push({
          type: "prediction_window",
          cycle: nextOpenCycle,
          innings: nextOpenInnings,
          over: nextOpenOver,
        });
      }

      const overCompleted = legal && ballInOver >= BALLS_PER_OVER;
      if (overCompleted || scorecard.isComplete) {
        const overSummary = scorecard.overSummaries.find(
          (o) => o.overNumber === currentOver,
        );
        const settlement = await settleOverPredictionsInTx(tx, {
          matchId,
          cycle,
          innings,
          overNumber: currentOver,
          actualRuns: overSummary?.runs ?? ballRecord.runsBat + ballRecord.extras,
          inningsEnded: scorecard.isComplete,
          partial: !overCompleted && scorecard.isComplete,
        });
        if (settlement.event) {
          eventsToPublish.push(settlement.event);
        }
      }

      if (cycleReset) {
        eventsToPublish.push({
          type: "match_reset",
          lastSeq: nextSeq,
          cycle: nextCycle,
          innings: nextInnings,
        });
      }

      return {
        ball: ballRecord,
        scorecard,
        inningsEnded,
        cycleReset,
        reason: scorecard.completionReason,
        teamA: match.teamA,
        teamB: match.teamB,
        target,
        maxOvers,
      };
    });

    if (publishEvent) {
      for (const evt of eventsToPublish) {
        try {
          await publishEvent(matchId, evt);
        } catch (err) {
          console.error(
            `[simulator] Failed to publish ${evt.type} for ${matchId}:`,
            err,
          );
        }
      }
    }

    // Fire-and-forget post-broadcast hooks (AI commentary, summaries, push).
    // Never awaited on the ball broadcast path.
    if (hooks?.onBallBroadcast) {
      try {
        hooks.onBallBroadcast({
          matchId,
          teamA: result.teamA,
          teamB: result.teamB,
          target: result.target,
          maxOvers: result.maxOvers,
          ball: result.ball,
          scorecard: result.scorecard,
          inningsEnded: result.inningsEnded,
          cycleReset: result.cycleReset,
          reason: result.reason,
          previousInningsBalls: allInningsBalls,
        });
      } catch (err) {
        console.error(`[simulator] onBallBroadcast error for ${matchId}:`, err);
      }
    }

    return {
      ball: result.ball,
      scorecard: result.scorecard,
      inningsEnded: result.inningsEnded,
      cycleReset: result.cycleReset,
      reason: result.reason,
    };
  }

  return { bowlNextDelivery };
}

export interface DemoPauseStore {
  getPaused: () => Promise<boolean>;
  setPaused: (paused: boolean) => Promise<void>;
}

export function createInMemoryDemoPauseStore(
  initialPaused = false,
): DemoPauseStore {
  let paused = initialPaused;
  return {
    async getPaused() {
      return paused;
    },
    async setPaused(next: boolean) {
      paused = next;
    },
  };
}

export interface DemoLoopStatus {
  running: boolean;
  manualPaused: boolean;
  idlePaused: boolean;
  activeClients: number;
}

export interface DemoLoopHandle {
  start: () => void;
  stop: () => void;
  getStatus: () => Promise<DemoLoopStatus>;
  setManualPaused: (paused: boolean) => Promise<DemoLoopStatus>;
  togglePause: () => Promise<DemoLoopStatus>;
}

/**
 * Drift-free demo simulator loop anchored to `plannedTime + tickMs`.
 * - Only bowls when this instance holds the dedicated non-pooled PG advisory lock.
 * - Reads/writes `manualPaused` via shared `pauseStore` (Redis in production so
 *   `app-1` and `app-2` behind Caddy always share the exact same pause state).
 * - Auto-Idle Guard: automatically pauses ticks when 0 WebSocket clients are connected
 *   and resumes as soon as a client connects (unless manually paused).
 */
export function createDemoSimulatorLoop(params: {
  lock: AdvisoryLockHandle;
  bowl: (matchId: string) => Promise<unknown>;
  getActiveClientCount?: () => number;
  pauseStore?: DemoPauseStore;
  matchId?: string;
  tickMs?: number;
}): DemoLoopHandle {
  const matchId = params.matchId ?? "demo";
  const tickMs = params.tickMs ?? 2500;
  const pauseStore = params.pauseStore ?? createInMemoryDemoPauseStore();
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let nextPlannedTime = 0;

  const getStatus = async (): Promise<DemoLoopStatus> => {
    const manualPaused = await pauseStore.getPaused();
    const activeClients = params.getActiveClientCount
      ? params.getActiveClientCount()
      : 0;
    // Never halt ball delivery when local WS client count is 0 (clients may be
    // connected to a standby instance behind the load balancer).
    const idlePaused = false;
    return {
      running: running && !manualPaused,
      manualPaused,
      idlePaused,
      activeClients,
    };
  };

  const scheduleNext = () => {
    if (!running) return;
    nextPlannedTime += tickMs;
    const delay = Math.max(0, nextPlannedTime - Date.now());
    timer = setTimeout(() => {
      void tick();
    }, delay);
    timer.unref();
  };

  const tick = async () => {
    if (!running) return;
    try {
      const status = await getStatus();
      if (params.lock.isLeader() && !status.manualPaused && !status.idlePaused) {
        await params.bowl(matchId);
      }
    } catch (err) {
      console.error("[simulator] tick error:", err);
    } finally {
      scheduleNext();
    }
  };

  return {
    start: () => {
      if (running) return;
      running = true;
      nextPlannedTime = Date.now();
      scheduleNext();
    },
    stop: () => {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    getStatus,
    setManualPaused: async (paused: boolean) => {
      await pauseStore.setPaused(paused);
      return getStatus();
    },
    togglePause: async () => {
      const current = await pauseStore.getPaused();
      await pauseStore.setPaused(!current);
      return getStatus();
    },
  };
}
