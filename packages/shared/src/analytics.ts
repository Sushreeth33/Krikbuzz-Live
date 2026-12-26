import {
  BALLS_PER_OVER,
  MAX_OVERS_PER_INNINGS,
  MAX_WICKETS,
  computeNextStrike,
  computeRunRate,
  computeScorecard,
  formatOvers,
  isBallFacedByBatter,
  isBowlerWicket,
  isChargedToBowler,
  isLegalDelivery,
  type CricketBallInput,
} from "./cricket.js";
import type { ExtraType, MatchSquads } from "./schemas.js";

export type AnalyticsBallInput = CricketBallInput & {
  matchId?: string;
  cycle?: number;
  fielder?: string | null;
  commentary?: string;
  commentarySource?: "ai" | "template";
  createdAt?: string;
};

export interface AnalyticsMatchInput {
  teamA: string;
  teamB: string;
  currentInnings: 1 | 2;
  maxOvers?: number;
  target?: number | null;
}

export interface WinProbabilityResult {
  team1Pct: number;
  team2Pct: number;
  battingTeamPct: number;
  bowlingTeamPct: number;
  favoredTeam: string;
}

export type CompactBallLabel =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "W"
  | "Wd"
  | "Nb"
  | "B"
  | "LB"
  | (string & {});

export interface GroupedOverBall {
  seq: number | null;
  ballInOver: number;
  isLegal: boolean;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  label: CompactBallLabel;
}

export interface OverEndBatter {
  name: string;
  runs: number;
  balls: number;
  isStriker: boolean;
}

export interface OverBowlerFigures {
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  formatted: string;
}

export interface GroupedOverSummary {
  overNumber: number;
  isComplete: boolean;
  runsInOver: number;
  wicketsInOver: number;
  bowlerName: string;
  bowlerFigures: OverBowlerFigures;
  balls: GroupedOverBall[];
  scoreAtEnd: {
    runs: number;
    wickets: number;
    overs: string;
  };
  battersAtEnd: OverEndBatter[];
}

export interface DetailedBatterRow {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalText: string;
  isOnCrease: boolean;
  isStriker: boolean;
}

export interface DetailedBowlerRow {
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  isCurrentBowler: boolean;
}

export interface DetailedFallOfWicket {
  wicketNumber: number;
  score: number;
  over: string;
  batterName: string;
}

export interface PartnershipRow {
  wicketNumber: number;
  batter1: string;
  batter2: string;
  batter1Runs: number;
  batter1Balls: number;
  batter2Runs: number;
  batter2Balls: number;
  runs: number;
  balls: number;
  isUnbroken: boolean;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  overs: string;
  runRate: number;
  isComplete: boolean;
  batters: DetailedBatterRow[];
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  didNotBat: string[];
  fallOfWickets: DetailedFallOfWicket[];
  partnerships: PartnershipRow[];
  bowlers: DetailedBowlerRow[];
}

export interface FullInningsScorecards {
  firstInnings: InningsScorecard | null;
  secondInnings: InningsScorecard | null;
}

export interface BatterLeaderRow {
  name: string;
  team: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
}

export interface BowlerLeaderRow {
  name: string;
  team: string;
  wickets: number;
  runs: number;
  overs: string;
  economy: number;
}

export interface MatchLeaders {
  mostRuns: BatterLeaderRow[];
  mostWickets: BowlerLeaderRow[];
  bestBowlingFigures: BowlerLeaderRow[];
  highestStrikeRate: BatterLeaderRow[];
  mostBoundaries: BatterLeaderRow[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function sortBySeq<T extends CricketBallInput>(balls: readonly T[]): T[] {
  return [...balls].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

export function getCompactBallLabel(ball: {
  runsBat: number;
  extras?: number;
  extraType: ExtraType | null;
  isWicket: boolean;
}): CompactBallLabel {
  if (ball.isWicket) return "W";
  const extras = Math.max(0, ball.extras ?? 0);
  if (ball.extraType === "wide") {
    return extras > 1 ? `${extras}Wd` : "Wd";
  }
  if (ball.extraType === "noball") {
    if (ball.runsBat > 0) return `Nb+${ball.runsBat}`;
    return extras > 1 ? `${extras}Nb` : "Nb";
  }
  if (ball.extraType === "bye") {
    return extras > 0 ? `${extras}B` : "B";
  }
  if (ball.extraType === "legbye") {
    return extras > 0 ? `${extras}LB` : "LB";
  }
  return String(clamp(ball.runsBat, 0, 6)) as CompactBallLabel;
}

function resolveFielder(
  ball: AnalyticsBallInput,
  normalizedType: string,
  bowlingSquad: readonly { name: string; isKeeper?: boolean }[],
): string | null {
  if (ball.fielder && ball.fielder.trim()) {
    return ball.fielder.trim();
  }
  if (bowlingSquad.length === 0) {
    return null;
  }
  if (normalizedType === "stumped") {
    const keeper = bowlingSquad.find((p) => p.isKeeper);
    return keeper?.name ?? bowlingSquad[0]!.name;
  }
  const index = Math.abs(ball.seq ?? 0) % bowlingSquad.length;
  return bowlingSquad[index]!.name;
}

function formatDismissalText(
  ball: AnalyticsBallInput,
  bowlingSquad: readonly { name: string; isKeeper?: boolean }[],
): string {
  const wicketType = ball.wicketType;
  const bowler = ball.bowler;
  if (!wicketType) return `b ${bowler}`;
  const normalized = wicketType.toLowerCase().replace(/[\s-]/g, "_");
  switch (normalized) {
    case "bowled":
      return `b ${bowler}`;
    case "lbw":
      return `lbw b ${bowler}`;
    case "caught": {
      const fielder = resolveFielder(ball, normalized, bowlingSquad);
      if (!fielder) return `c & b ${bowler}`;
      if (fielder.toLowerCase() === bowler.toLowerCase()) {
        return `c & b ${bowler}`;
      }
      return `c ${fielder} b ${bowler}`;
    }
    case "stumped": {
      const keeper = resolveFielder(ball, normalized, bowlingSquad);
      return keeper ? `st †${keeper} b ${bowler}` : `st b ${bowler}`;
    }
    case "hit_wicket":
      return `hit wicket b ${bowler}`;
    case "run_out":
    case "runout": {
      const fielder = resolveFielder(ball, normalized, bowlingSquad);
      return fielder ? `run out (${fielder})` : "run out";
    }
    case "retired_hurt":
      return "retired hurt";
    case "obstructing_field":
      return "obstructing field";
    case "timed_out":
      return "timed out";
    default:
      return `${wicketType.replace(/_/g, " ")} b ${bowler}`;
  }
}

/**
 * Deterministic T5 win-probability model.
 * - Handles 0 balls cleanly (50/50).
 * - 1st innings: compares projected score vs par (~52 for 5 overs) weighted by wickets
 *   in hand and balls remaining, clamped smoothly to 5..95.
 * - 2nd innings: compares RRR vs achievable rate given wickets in hand and balls remaining;
 *   snaps to 100/0 on result, 50/50 on exact tie.
 */
export function computeWinProbability(
  balls: readonly AnalyticsBallInput[],
  match: AnalyticsMatchInput,
): WinProbabilityResult {
  const maxOvers = match.maxOvers ?? MAX_OVERS_PER_INNINGS;
  const maxLegalBalls = maxOvers * BALLS_PER_OVER;
  const isSecond = match.currentInnings === 2;
  const battingTeam = isSecond ? match.teamB : match.teamA;
  const bowlingTeam = isSecond ? match.teamA : match.teamB;

  const currentBalls = sortBySeq(
    balls.filter((b) => b.innings === match.currentInnings),
  );

  if (currentBalls.length === 0) {
    return {
      team1Pct: 50,
      team2Pct: 50,
      battingTeamPct: 50,
      bowlingTeamPct: 50,
      favoredTeam: "even",
    };
  }

  const sc = computeScorecard(currentBalls, {
    maxOvers,
    target: isSecond ? match.target ?? null : null,
  });

  const ballsRemaining = Math.max(0, maxLegalBalls - sc.legalBalls);
  const wicketsInHand = Math.max(0, MAX_WICKETS - sc.wickets);
  const progress = maxLegalBalls > 0 ? sc.legalBalls / maxLegalBalls : 0;

  let battingPct = 50;

  if (!isSecond) {
    // Par score scales linearly from 52 for a 5-over innings.
    const parScore = 52 * (maxOvers / 5);
    const wicketFactor = 0.45 + 0.55 * (wicketsInHand / MAX_WICKETS);
    const expectedRemainingRuns =
      ballsRemaining * (parScore / maxLegalBalls) * wicketFactor;
    const projectedScore = sc.totalRuns + expectedRemainingRuns;
    const diff = projectedScore - parScore;

    // Confidence grows gently as the innings progresses, clamped strictly to 5..95.
    const logistic = 100 / (1 + Math.exp(-(diff / (8 + 4 * (1 - progress)))));
    battingPct = Math.round(clamp(logistic, 5, 95));
  } else {
    const target = match.target ?? null;
    if (target === null) {
      battingPct = 50;
    } else if (sc.totalRuns >= target) {
      battingPct = 100;
    } else if (sc.isComplete) {
      battingPct = sc.totalRuns === target - 1 ? 50 : 0;
    } else {
      const runsNeeded = Math.max(0, target - sc.totalRuns);
      const rrr = ballsRemaining > 0 ? (runsNeeded / ballsRemaining) * 6 : 99;
      // Base achievable scoring rate in T5 adjusted by wickets in hand.
      const achievableRate = 10.4 * (0.4 + 0.6 * (wicketsInHand / MAX_WICKETS));
      const margin = achievableRate - rrr;
      const raw = 100 / (1 + Math.exp(-(margin / 2.8)));
      battingPct = Math.round(clamp(raw, 5, 95));
    }
  }

  const bowlingPct = 100 - battingPct;
  const team1Pct = isSecond ? bowlingPct : battingPct;
  const team2Pct = isSecond ? battingPct : bowlingPct;

  let favoredTeam = "even";
  if (team1Pct > team2Pct) favoredTeam = match.teamA;
  else if (team2Pct > team1Pct) favoredTeam = match.teamB;

  return {
    team1Pct,
    team2Pct,
    battingTeamPct: battingPct,
    bowlingTeamPct: bowlingPct,
    favoredTeam,
  };
}

/**
 * Groups deliveries for a single innings into ordered over-by-over summaries
 * with compact labels, cumulative end-of-over score, and active batters at over end.
 */
export function groupBallsByOver(
  balls: readonly AnalyticsBallInput[],
  innings: 1 | 2,
): GroupedOverSummary[] {
  const inningsBalls = sortBySeq(balls.filter((b) => b.innings === innings));
  if (inningsBalls.length === 0) return [];

  const overBuckets = new Map<number, AnalyticsBallInput[]>();
  for (const ball of inningsBalls) {
    const existing = overBuckets.get(ball.overNumber);
    if (existing) existing.push(ball);
    else overBuckets.set(ball.overNumber, [ball]);
  }

  const orderedOverNumbers = Array.from(overBuckets.keys()).sort((a, b) => a - b);

  let cumulativeRuns = 0;
  let cumulativeWickets = 0;
  let cumulativeLegalBalls = 0;

  const batterTotals = new Map<string, { runs: number; balls: number }>();
  const bowlerTotals = new Map<
    string,
    { legalBalls: number; maidens: number; runs: number; wickets: number }
  >();
  const dismissedSet = new Set<string>();
  const summaries: GroupedOverSummary[] = [];

  for (const overNumber of orderedOverNumbers) {
    const overBalls = overBuckets.get(overNumber)!;
    let runsInOver = 0;
    let wicketsInOver = 0;
    let legalInOver = 0;
    let bowlerChargedInOver = 0;
    let lastBowler = overBalls[0]!.bowler;
    let lastBall: AnalyticsBallInput | null = null;

    const groupedBalls: GroupedOverBall[] = [];

    for (const ball of overBalls) {
      const legal = ball.isLegal ?? isLegalDelivery(ball.extraType);
      const ballRuns = ball.runsBat + ball.extras;
      const runsChargedToBowler =
        ball.runsBat + (isChargedToBowler(ball.extraType) ? ball.extras : 0);

      runsInOver += ballRuns;
      cumulativeRuns += ballRuns;
      bowlerChargedInOver += runsChargedToBowler;
      if (legal) {
        legalInOver += 1;
        cumulativeLegalBalls += 1;
      }

      const bwEntry = bowlerTotals.get(ball.bowler) ?? {
        legalBalls: 0,
        maidens: 0,
        runs: 0,
        wickets: 0,
      };
      if (legal) bwEntry.legalBalls += 1;
      bwEntry.runs += runsChargedToBowler;
      if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
        bwEntry.wickets += 1;
      }
      bowlerTotals.set(ball.bowler, bwEntry);

      const strikerEntry = batterTotals.get(ball.striker) ?? { runs: 0, balls: 0 };
      strikerEntry.runs += ball.runsBat;
      if (isBallFacedByBatter(ball.extraType)) {
        strikerEntry.balls += 1;
      }
      batterTotals.set(ball.striker, strikerEntry);

      if (!batterTotals.has(ball.nonStriker)) {
        batterTotals.set(ball.nonStriker, { runs: 0, balls: 0 });
      }

      if (ball.isWicket) {
        wicketsInOver += 1;
        cumulativeWickets += 1;
        dismissedSet.add(ball.playerOut ?? ball.striker);
      }

      lastBowler = ball.bowler;
      lastBall = ball;

      groupedBalls.push({
        seq: ball.seq ?? null,
        ballInOver: ball.ballInOver ?? legalInOver,
        isLegal: legal,
        runsBat: ball.runsBat,
        extras: ball.extras,
        extraType: ball.extraType,
        isWicket: ball.isWicket,
        label: getCompactBallLabel(ball),
      });
    }

    const isComplete = legalInOver >= BALLS_PER_OVER;

    // Credit maiden immediately to snapshot accurately at end of this over.
    const activeBowlerTotals = bowlerTotals.get(lastBowler) ?? {
      legalBalls: 0,
      maidens: 0,
      runs: 0,
      wickets: 0,
    };
    if (isComplete && bowlerChargedInOver === 0) {
      activeBowlerTotals.maidens += 1;
      bowlerTotals.set(lastBowler, activeBowlerTotals);
    }

    const oversFormatted = formatOvers(activeBowlerTotals.legalBalls);
    const bowlerFigures: OverBowlerFigures = {
      overs: oversFormatted,
      maidens: activeBowlerTotals.maidens,
      runs: activeBowlerTotals.runs,
      wickets: activeBowlerTotals.wickets,
      formatted: `${oversFormatted}-${activeBowlerTotals.maidens}-${activeBowlerTotals.runs}-${activeBowlerTotals.wickets}`,
    };

    const battersAtEnd: OverEndBatter[] = [];

    if (lastBall) {
      const rotated = computeNextStrike({
        striker: lastBall.striker,
        nonStriker: lastBall.nonStriker,
        runsBat: lastBall.runsBat,
        extras: lastBall.extras,
        extraType: lastBall.extraType,
        isLegal: lastBall.isLegal ?? isLegalDelivery(lastBall.extraType),
        legalBallsInOverAfter: legalInOver,
        isWicket: lastBall.isWicket,
        playerOut: lastBall.playerOut,
        nextBatter: null,
      });

      const activeCandidates = [rotated.striker, rotated.nonStriker];
      for (const name of activeCandidates) {
        if (dismissedSet.has(name)) continue;
        if (battersAtEnd.some((b) => b.name === name)) continue;
        const stat = batterTotals.get(name) ?? { runs: 0, balls: 0 };
        battersAtEnd.push({
          name,
          runs: stat.runs,
          balls: stat.balls,
          isStriker: name === rotated.striker,
        });
      }
    }

    summaries.push({
      overNumber,
      isComplete,
      runsInOver,
      wicketsInOver,
      bowlerName: lastBowler,
      bowlerFigures,
      balls: groupedBalls,
      scoreAtEnd: {
        runs: cumulativeRuns,
        wickets: cumulativeWickets,
        overs: formatOvers(cumulativeLegalBalls),
      },
      battersAtEnd: battersAtEnd.slice(0, 2),
    });
  }

  return summaries;
}

function buildSingleInningsScorecard(params: {
  innings: 1 | 2;
  inningsBalls: AnalyticsBallInput[];
  battingTeam: string;
  bowlingTeam: string;
  battingSquadNames: readonly string[];
  bowlingSquad: readonly { name: string; isKeeper?: boolean }[];
  maxOvers: number;
  target: number | null;
}): InningsScorecard | null {
  const sorted = sortBySeq(params.inningsBalls);
  if (sorted.length === 0) return null;

  const sc = computeScorecard(sorted, {
    maxOvers: params.maxOvers,
    target: params.target,
  });

  // Track batters in strict entry order with rich dismissal text.
  const batterOrder: string[] = [];
  const batterMap = new Map<
    string,
    {
      name: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      isOut: boolean;
      dismissalText: string;
    }
  >();

  const ensureBatter = (name: string) => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissalText: "not out",
      };
      batterMap.set(name, entry);
      batterOrder.push(name);
    }
    return entry;
  };

  // Track bowlers in entry order + per-over bowler runs/legal count for maidens.
  const bowlerOrder: string[] = [];
  const bowlerMap = new Map<
    string,
    {
      name: string;
      legalBalls: number;
      runs: number;
      wickets: number;
      maidens: number;
    }
  >();
  const overBowlerMap = new Map<
    string,
    { bowler: string; legalBalls: number; runsCharged: number }
  >();

  const ensureBowler = (name: string) => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = { name, legalBalls: 0, runs: 0, wickets: 0, maidens: 0 };
      bowlerMap.set(name, entry);
      bowlerOrder.push(name);
    }
    return entry;
  };

  const fallOfWickets: DetailedFallOfWicket[] = [];
  const partnerships: PartnershipRow[] = [];

  let cumulativeRuns = 0;
  let cumulativeWickets = 0;
  let cumulativeLegalBalls = 0;

  let currentStandRuns = 0;
  let currentStandBalls = 0;
  let currentStandBat1 = sorted[0]!.striker;
  let currentStandBat2 = sorted[0]!.nonStriker;
  let currentStandBat1Runs = 0;
  let currentStandBat1Balls = 0;
  let currentStandBat2Runs = 0;
  let currentStandBat2Balls = 0;
  let nextWicketNumber = 1;

  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;

  for (const ball of sorted) {
    const legal = ball.isLegal ?? isLegalDelivery(ball.extraType);
    const ballRuns = ball.runsBat + ball.extras;
    cumulativeRuns += ballRuns;
    if (legal) cumulativeLegalBalls += 1;

    if (ball.extraType === "wide") wides += ball.extras;
    else if (ball.extraType === "noball") noBalls += ball.extras;
    else if (ball.extraType === "bye") byes += ball.extras;
    else if (ball.extraType === "legbye") legByes += ball.extras;

    const striker = ensureBatter(ball.striker);
    ensureBatter(ball.nonStriker);
    striker.runs += ball.runsBat;
    if (isBallFacedByBatter(ball.extraType)) {
      striker.balls += 1;
    }
    if (ball.runsBat === 4) striker.fours += 1;
    else if (ball.runsBat === 6) striker.sixes += 1;

    const bowler = ensureBowler(ball.bowler);
    const runsChargedToBowler =
      ball.runsBat + (isChargedToBowler(ball.extraType) ? ball.extras : 0);
    if (legal) bowler.legalBalls += 1;
    bowler.runs += runsChargedToBowler;

    const overBowlerKey = `${ball.overNumber}:${ball.bowler}`;
    const ob = overBowlerMap.get(overBowlerKey) ?? {
      bowler: ball.bowler,
      legalBalls: 0,
      runsCharged: 0,
    };
    if (legal) ob.legalBalls += 1;
    ob.runsCharged += runsChargedToBowler;
    overBowlerMap.set(overBowlerKey, ob);

    // Partnership accumulation (per-batter bat runs & balls + total incl. extras)
    if (currentStandRuns === 0 && currentStandBalls === 0) {
      currentStandBat1 = ball.striker;
      currentStandBat2 = ball.nonStriker;
    }
    currentStandRuns += ballRuns;
    const faced = isBallFacedByBatter(ball.extraType);
    if (faced) {
      currentStandBalls += 1;
    }
    if (ball.striker === currentStandBat1) {
      currentStandBat1Runs += ball.runsBat;
      if (faced) currentStandBat1Balls += 1;
    } else if (ball.striker === currentStandBat2) {
      currentStandBat2Runs += ball.runsBat;
      if (faced) currentStandBat2Balls += 1;
    }

    if (ball.isWicket) {
      cumulativeWickets += 1;
      const outName = ball.playerOut ?? ball.striker;
      const dismissed = ensureBatter(outName);
      dismissed.isOut = true;
      dismissed.dismissalText = formatDismissalText(ball, params.bowlingSquad);

      if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
        bowler.wickets += 1;
      }

      fallOfWickets.push({
        wicketNumber: cumulativeWickets,
        score: cumulativeRuns,
        over: formatOvers(cumulativeLegalBalls),
        batterName: outName,
      });

      partnerships.push({
        wicketNumber: nextWicketNumber,
        batter1: currentStandBat1,
        batter2: currentStandBat2,
        batter1Runs: currentStandBat1Runs,
        batter1Balls: currentStandBat1Balls,
        batter2Runs: currentStandBat2Runs,
        batter2Balls: currentStandBat2Balls,
        runs: currentStandRuns,
        balls: currentStandBalls,
        isUnbroken: false,
      });

      nextWicketNumber += 1;
      currentStandRuns = 0;
      currentStandBalls = 0;
      currentStandBat1Runs = 0;
      currentStandBat1Balls = 0;
      currentStandBat2Runs = 0;
      currentStandBat2Balls = 0;
    }
  }

  // Push unbroken partnership if runs or balls remain after the last wicket.
  if (currentStandRuns > 0 || currentStandBalls > 0 || partnerships.length === 0) {
    partnerships.push({
      wicketNumber: nextWicketNumber,
      batter1: currentStandBat1,
      batter2: currentStandBat2,
      batter1Runs: currentStandBat1Runs,
      batter1Balls: currentStandBat1Balls,
      batter2Runs: currentStandBat2Runs,
      batter2Balls: currentStandBat2Balls,
      runs: currentStandRuns,
      balls: currentStandBalls,
      isUnbroken: true,
    });
  }

  // Compute maidens: complete 6-legal-ball over with 0 runs charged to bowler.
  for (const ob of overBowlerMap.values()) {
    if (ob.legalBalls >= BALLS_PER_OVER && ob.runsCharged === 0) {
      const bowler = bowlerMap.get(ob.bowler);
      if (bowler) bowler.maidens += 1;
    }
  }

  const lastBall = sorted[sorted.length - 1]!;
  const currentStrikerName = sc.currentStriker;
  const currentBowlerName = lastBall.bowler;

  const batters: DetailedBatterRow[] = batterOrder.map((name) => {
    const b = batterMap.get(name)!;
    const isOnCrease =
      !b.isOut &&
      (name === lastBall.striker || name === lastBall.nonStriker) &&
      !sc.isComplete;
    return {
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate:
        b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
      isOut: b.isOut,
      dismissalText: b.dismissalText,
      isOnCrease,
      isStriker: isOnCrease && name === currentStrikerName,
    };
  });

  const battedSet = new Set(batterOrder);
  const didNotBat = params.battingSquadNames.filter(
    (name) => !battedSet.has(name),
  );

  const bowlers: DetailedBowlerRow[] = bowlerOrder.map((name) => {
    const bw = bowlerMap.get(name)!;
    return {
      name: bw.name,
      overs: formatOvers(bw.legalBalls),
      maidens: bw.maidens,
      runs: bw.runs,
      wickets: bw.wickets,
      economy: computeRunRate(bw.runs, bw.legalBalls),
      isCurrentBowler: !sc.isComplete && name === currentBowlerName,
    };
  });

  return {
    innings: params.innings,
    battingTeam: params.battingTeam,
    bowlingTeam: params.bowlingTeam,
    totalRuns: sc.totalRuns,
    wickets: sc.wickets,
    overs: sc.overs,
    runRate: sc.runRate,
    isComplete: sc.isComplete,
    batters,
    extras: {
      total: wides + noBalls + byes + legByes,
      wides,
      noBalls,
      byes,
      legByes,
    },
    didNotBat,
    fallOfWickets,
    partnerships,
    bowlers,
  };
}

/**
 * Builds complete 1st and 2nd innings scorecards including extras breakdown,
 * didNotBat list, fall of wickets, partnerships, maidens, and bowler-credit rules.
 */
export function computeFullInningsScorecards(
  balls: readonly AnalyticsBallInput[],
  squads: MatchSquads | undefined,
  team1: string,
  team2: string,
  options?: { maxOvers?: number; firstInningsTarget?: number | null },
): FullInningsScorecards {
  const maxOvers = options?.maxOvers ?? MAX_OVERS_PER_INNINGS;
  const inn1Balls = balls.filter((b) => b.innings === 1);
  const inn2Balls = balls.filter((b) => b.innings === 2);

  const firstInnings = buildSingleInningsScorecard({
    innings: 1,
    inningsBalls: inn1Balls,
    battingTeam: team1,
    bowlingTeam: team2,
    battingSquadNames: squads?.teamA.map((p) => p.name) ?? [],
    bowlingSquad: squads?.teamB ?? [],
    maxOvers,
    target: null,
  });

  const derivedTarget =
    options?.firstInningsTarget ??
    (firstInnings ? firstInnings.totalRuns + 1 : null);

  const secondInnings = buildSingleInningsScorecard({
    innings: 2,
    inningsBalls: inn2Balls,
    battingTeam: team2,
    bowlingTeam: team1,
    battingSquadNames: squads?.teamB.map((p) => p.name) ?? [],
    bowlingSquad: squads?.teamA ?? [],
    maxOvers,
    target: derivedTarget,
  });

  return { firstInnings, secondInnings };
}

/**
 * Aggregates batting and bowling leaderboards across both innings of the current cycle.
 */
export function computeMatchLeaders(
  balls: readonly AnalyticsBallInput[],
  team1: string,
  team2: string,
): MatchLeaders {
  const batterStats = new Map<
    string,
    {
      name: string;
      team: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
    }
  >();

  const bowlerStats = new Map<
    string,
    {
      name: string;
      team: string;
      legalBalls: number;
      runs: number;
      wickets: number;
    }
  >();

  for (const ball of sortBySeq(balls)) {
    const battingTeam = ball.innings === 1 ? team1 : team2;
    const bowlingTeam = ball.innings === 1 ? team2 : team1;
    const legal = ball.isLegal ?? isLegalDelivery(ball.extraType);

    const bKey = `${battingTeam}:${ball.striker}`;
    const bEntry = batterStats.get(bKey) ?? {
      name: ball.striker,
      team: battingTeam,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
    };
    bEntry.runs += ball.runsBat;
    if (isBallFacedByBatter(ball.extraType)) {
      bEntry.balls += 1;
    }
    if (ball.runsBat === 4) bEntry.fours += 1;
    else if (ball.runsBat === 6) bEntry.sixes += 1;
    batterStats.set(bKey, bEntry);

    const bwKey = `${bowlingTeam}:${ball.bowler}`;
    const bwEntry = bowlerStats.get(bwKey) ?? {
      name: ball.bowler,
      team: bowlingTeam,
      legalBalls: 0,
      runs: 0,
      wickets: 0,
    };
    if (legal) bwEntry.legalBalls += 1;
    bwEntry.runs +=
      ball.runsBat + (isChargedToBowler(ball.extraType) ? ball.extras : 0);
    if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
      bwEntry.wickets += 1;
    }
    bowlerStats.set(bwKey, bwEntry);
  }

  const allBatters: BatterLeaderRow[] = Array.from(batterStats.values()).map(
    (b) => ({
      name: b.name,
      team: b.team,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate:
        b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
    }),
  );

  const allBowlers: BowlerLeaderRow[] = Array.from(bowlerStats.values()).map(
    (bw) => ({
      name: bw.name,
      team: bw.team,
      wickets: bw.wickets,
      runs: bw.runs,
      overs: formatOvers(bw.legalBalls),
      economy: computeRunRate(bw.runs, bw.legalBalls),
    }),
  );

  const mostRuns = [...allBatters]
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, 5);

  const mostWickets = [...allBowlers]
    .sort(
      (a, b) =>
        b.wickets - a.wickets || a.runs - b.runs || a.economy - b.economy,
    )
    .slice(0, 5);

  const bestBowlingFigures = [...allBowlers]
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
    .slice(0, 5);

  const qualifiedMin3 = allBatters.filter((b) => b.balls >= 3);
  const srPool =
    qualifiedMin3.length > 0
      ? qualifiedMin3
      : allBatters.filter((b) => b.balls >= 1);
  const highestStrikeRate = [...srPool]
    .sort((a, b) => b.strikeRate - a.strikeRate || b.runs - a.runs)
    .slice(0, 5);

  const mostBoundaries = [...allBatters]
    .filter((b) => b.fours + b.sixes > 0)
    .sort(
      (a, b) =>
        b.fours + b.sixes - (a.fours + a.sixes) ||
        b.sixes - a.sixes ||
        b.runs - a.runs,
    )
    .slice(0, 5);

  return {
    mostRuns,
    mostWickets,
    bestBowlingFigures,
    highestStrikeRate,
    mostBoundaries,
  };
}

export interface ProjectedScoreBenchmark {
  rpo: number;
  projected: number;
}

export interface ProjectedScoreResult {
  currentRR: number;
  atCurrentRR: number;
  totalRuns: number;
  legalBalls: number;
  totalOvers: number;
  benchmarks: ProjectedScoreBenchmark[];
}

/**
 * Pure deterministic 1st-innings projected score calculator.
 * Returns `null` during the 2nd innings or before the first legal ball is bowled.
 */
export function computeProjectedScore(
  balls: readonly AnalyticsBallInput[],
  totalOvers: number = MAX_OVERS_PER_INNINGS,
): ProjectedScoreResult | null {
  if (balls.some((b) => b.innings === 2)) {
    return null;
  }

  const inn1Balls = sortBySeq(balls.filter((b) => b.innings === 1));
  if (inn1Balls.length === 0) {
    return null;
  }

  const sc = computeScorecard(inn1Balls, { maxOvers: totalOvers, target: null });
  if (sc.legalBalls <= 0) {
    return null;
  }

  const maxLegalBalls = totalOvers * BALLS_PER_OVER;
  const ballsRemaining = Math.max(0, maxLegalBalls - sc.legalBalls);
  const oversRemaining = ballsRemaining / BALLS_PER_OVER;

  const atCurrentRR = Math.max(
    sc.totalRuns,
    Math.round(sc.totalRuns + oversRemaining * sc.runRate),
  );

  const benchmarks: ProjectedScoreBenchmark[] = [10, 12, 14].map((rpo) => ({
    rpo,
    projected: Math.max(
      sc.totalRuns,
      Math.round(sc.totalRuns + oversRemaining * rpo),
    ),
  }));

  return {
    currentRR: sc.runRate,
    atCurrentRR,
    totalRuns: sc.totalRuns,
    legalBalls: sc.legalBalls,
    totalOvers,
    benchmarks,
  };
}
