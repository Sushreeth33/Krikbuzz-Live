import type { ExtraType, PredictionBucket } from "./schemas.js";

export const MAX_OVERS_PER_INNINGS = 5;
export const MAX_WICKETS = 10;
export const BALLS_PER_OVER = 6;

export interface CricketBallInput {
  seq?: number;
  innings: number;
  overNumber: number;
  ballInOver?: number;
  isLegal?: boolean;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  playerOut: string | null;
  striker: string;
  nonStriker: string;
  bowler: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissal: string | null;
  strikeRate: number;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface FallOfWicket {
  seq: number | null;
  over: string;
  score: number;
  wickets: number;
  playerOut: string;
  wicketType: string | null;
}

export interface OverSummary {
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  complete: boolean;
  bucket: PredictionBucket;
}

export type InningsEndReason = "target_chased" | "all_out" | "overs_done" | null;

export interface Scorecard {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  requiredRunRate: number | null;
  runsNeeded: number | null;
  target: number | null;
  maxOvers: number;
  extrasTotal: number;
  extrasBreakdown: {
    wide: number;
    noball: number;
    bye: number;
    legbye: number;
  };
  fours: number;
  sixes: number;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  overSummaries: OverSummary[];
  currentStriker: string | null;
  currentNonStriker: string | null;
  currentBowler: string | null;
  isComplete: boolean;
  completionReason: InningsEndReason;
}

export function isLegalDelivery(extraType: ExtraType | null): boolean {
  return extraType !== "wide" && extraType !== "noball";
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safeBalls / BALLS_PER_OVER)}.${safeBalls % BALLS_PER_OVER}`;
}

export function computeRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((totalRuns / legalBalls) * BALLS_PER_OVER).toFixed(2));
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  "0-5": 0,
  "6-10": 1,
  "11+": 2,
};

/**
 * Scores a prediction bucket against actual over runs:
 * - Exact bucket match: 10 points
 * - Adjacent bucket (either side): 3 points
 * - Opposite bucket: 0 points
 */
export function scorePrediction(
  predictedBucket: PredictionBucket,
  actualRuns: number,
): 10 | 3 | 0 {
  const actualBucket = getBucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predictedBucket] - BUCKET_INDEX[actualBucket]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function isBowlerWicket(
  isWicket: boolean,
  wicketType: string | null,
): boolean {
  if (!isWicket) return false;
  if (!wicketType) return true;
  const normalized = wicketType.toLowerCase().replace(/[\s-]/g, "_");
  return (
    normalized !== "run_out" &&
    normalized !== "runout" &&
    normalized !== "retired_hurt" &&
    normalized !== "obstructing_field" &&
    normalized !== "timed_out"
  );
}

export function isChargedToBowler(extraType: ExtraType | null): boolean {
  return extraType !== "bye" && extraType !== "legbye";
}

export function isBallFacedByBatter(extraType: ExtraType | null): boolean {
  return extraType !== "wide";
}

export function isInningsComplete(params: {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  maxOvers?: number;
  target?: number | null;
}): { complete: boolean; reason: InningsEndReason } {
  const maxOvers = params.maxOvers ?? MAX_OVERS_PER_INNINGS;
  const maxLegalBalls = maxOvers * BALLS_PER_OVER;

  if (
    params.target !== null &&
    params.target !== undefined &&
    params.totalRuns >= params.target
  ) {
    return { complete: true, reason: "target_chased" };
  }
  if (params.wickets >= MAX_WICKETS) {
    return { complete: true, reason: "all_out" };
  }
  if (params.legalBalls >= maxLegalBalls) {
    return { complete: true, reason: "overs_done" };
  }
  return { complete: false, reason: null };
}

export function getCrossingRuns(ball: {
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
}): number {
  if (ball.extraType === "bye" || ball.extraType === "legbye") {
    return ball.extras;
  }
  if (ball.extraType === "wide") {
    return Math.max(0, ball.extras - 1);
  }
  return ball.runsBat;
}

export function computeNextStrike(params: {
  striker: string;
  nonStriker: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  legalBallsInOverAfter: number;
  isWicket: boolean;
  playerOut: string | null;
  nextBatter?: string | null;
}): { striker: string; nonStriker: string } {
  let striker = params.striker;
  let nonStriker = params.nonStriker;

  // Replace dismissed batter at whichever end they got out (handles non-striker run-outs).
  if (params.isWicket && params.nextBatter) {
    const outName = params.playerOut ?? striker;
    if (outName === nonStriker) {
      nonStriker = params.nextBatter;
    } else {
      striker = params.nextBatter;
    }
  }

  // Batters cross on odd completed runs.
  if (getCrossingRuns(params) % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // Swap ends at the completion of a legal over.
  if (params.isLegal && params.legalBallsInOverAfter === BALLS_PER_OVER) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  return { striker, nonStriker };
}

/**
 * Pure scorecard calculator over a single innings' deliveries.
 * Handles wides, no-balls, byes, leg-byes, non-striker run-outs via `playerOut`,
 * bowler wicket exclusions, strike tracking, over buckets, and innings end conditions.
 */
export function computeScorecard(
  balls: readonly CricketBallInput[],
  options?: {
    maxOvers?: number;
    target?: number | null;
  },
): Scorecard {
  const maxOvers = options?.maxOvers ?? MAX_OVERS_PER_INNINGS;
  const target = options?.target ?? null;

  const sorted = [...balls].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extrasTotal = 0;
  let fours = 0;
  let sixes = 0;

  const extrasBreakdown = {
    wide: 0,
    noball: 0,
    bye: 0,
    legbye: 0,
  };

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const fallOfWickets: FallOfWicket[] = [];
  const overMap = new Map<number, OverSummary>();

  const getOrCreateBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissal: null,
        strikeRate: 0,
      };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const getOrCreateBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: "0.0",
        runsConceded: 0,
        wickets: 0,
        economy: 0,
      };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  let currentStriker: string | null = null;
  let currentNonStriker: string | null = null;
  let currentBowler: string | null = null;

  for (const ball of sorted) {
    const legal = ball.isLegal ?? isLegalDelivery(ball.extraType);
    const ballRuns = ball.runsBat + ball.extras;

    totalRuns += ballRuns;
    extrasTotal += ball.extras;
    if (ball.extraType) {
      extrasBreakdown[ball.extraType] += ball.extras;
    }

    if (legal) {
      legalBalls += 1;
    }

    const batter = getOrCreateBatter(ball.striker);
    getOrCreateBatter(ball.nonStriker);
    batter.runs += ball.runsBat;
    if (isBallFacedByBatter(ball.extraType)) {
      batter.ballsFaced += 1;
    }
    if (ball.runsBat === 4) {
      batter.fours += 1;
      fours += 1;
    } else if (ball.runsBat === 6) {
      batter.sixes += 1;
      sixes += 1;
    }

    const bowler = getOrCreateBowler(ball.bowler);
    if (legal) {
      bowler.legalBalls += 1;
    }
    bowler.runsConceded +=
      ball.runsBat + (isChargedToBowler(ball.extraType) ? ball.extras : 0);

    let over = overMap.get(ball.overNumber);
    if (!over) {
      over = {
        overNumber: ball.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        complete: false,
        bucket: "0-5",
      };
      overMap.set(ball.overNumber, over);
    }
    over.runs += ballRuns;
    if (legal) {
      over.legalBalls += 1;
    }

    if (ball.isWicket) {
      wickets += 1;
      over.wickets += 1;

      const outName = ball.playerOut ?? ball.striker;
      const dismissedBatter = getOrCreateBatter(outName);
      dismissedBatter.isOut = true;
      dismissedBatter.dismissal = ball.wicketType ?? "out";

      if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
        bowler.wickets += 1;
      }

      fallOfWickets.push({
        seq: ball.seq ?? null,
        over: formatOvers(legalBalls),
        score: totalRuns,
        wickets,
        playerOut: outName,
        wicketType: ball.wicketType,
      });
    }

    over.complete = over.legalBalls >= BALLS_PER_OVER;
    over.bucket = getBucketForRuns(over.runs);

    currentStriker = ball.striker;
    currentNonStriker = ball.nonStriker;
    currentBowler = ball.bowler;
  }

  for (const batter of batterMap.values()) {
    batter.strikeRate =
      batter.ballsFaced > 0
        ? Number(((batter.runs / batter.ballsFaced) * 100).toFixed(1))
        : 0;
  }

  for (const bowler of bowlerMap.values()) {
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy = computeRunRate(bowler.runsConceded, bowler.legalBalls);
  }

  const endStatus = isInningsComplete({
    totalRuns,
    wickets,
    legalBalls,
    maxOvers,
    target,
  });

  const ballsRemaining = Math.max(0, maxOvers * BALLS_PER_OVER - legalBalls);
  const runsNeeded =
    target !== null ? Math.max(0, target - totalRuns) : null;
  const requiredRunRate =
    target !== null && !endStatus.complete && runsNeeded !== null
      ? ballsRemaining > 0
        ? Number(((runsNeeded / ballsRemaining) * BALLS_PER_OVER).toFixed(2))
        : null
      : null;

  return {
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(totalRuns, legalBalls),
    requiredRunRate,
    runsNeeded,
    target,
    maxOvers,
    extrasTotal,
    extrasBreakdown,
    fours,
    sixes,
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
    fallOfWickets,
    overSummaries: Array.from(overMap.values()).sort(
      (a, b) => a.overNumber - b.overNumber,
    ),
    currentStriker,
    currentNonStriker,
    currentBowler,
    isComplete: endStatus.complete,
    completionReason: endStatus.reason,
  };
}
