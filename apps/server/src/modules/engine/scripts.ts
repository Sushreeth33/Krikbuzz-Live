import type { ExtraType } from "@krikbuzz/shared";

export interface ScriptedDelivery {
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  dismissNonStriker?: boolean;
}

export const TEAM_A_BATTERS = [
  "Rohit Verma",
  "Ishaan Nair",
  "Virat Menon",
  "Surya Iyer",
  "Hardik Rao",
  "Rishabh Jain",
  "Ravindra Gill",
  "Axar Kulkarni",
  "Shardul Joshi",
  "Jasprit Desai",
  "Arshdeep Sethi",
] as const;

export const TEAM_B_BATTERS = [
  "Shubman Kapoor",
  "KL Sharma",
  "Shreyas Patil",
  "Rinku Bose",
  "Sanju Reddy",
  "Krunal Bhat",
  "Deepak Chahal",
  "Bhuvneshwar Das",
  "Mohammed Siraj",
  "Yuzvendra Rawat",
  "Umran Malik",
] as const;

export const TEAM_A_BOWLERS = [
  "Jasprit Desai",
  "Arshdeep Sethi",
  "Hardik Rao",
  "Ravindra Gill",
  "Axar Kulkarni",
] as const;

export const TEAM_B_BOWLERS = [
  "Bhuvneshwar Das",
  "Mohammed Siraj",
  "Umran Malik",
  "Yuzvendra Rawat",
  "Deepak Chahal",
] as const;

const d = (
  runsBat: number,
  extras = 0,
  extraType: ExtraType | null = null,
  isWicket = false,
  wicketType: string | null = null,
  dismissNonStriker = false,
): ScriptedDelivery => ({
  runsBat,
  extras,
  extraType,
  isWicket,
  wicketType,
  dismissNonStriker,
});

/**
 * 10 deterministic 5-over T20-style scripted innings templates indexed by `cycle % 10`.
 * Provides realistic variety (boundaries, dots, extras, wickets, run-outs) while keeping
 * commentary cacheable and simulator runs reproducible.
 */
const OVER_PATTERNS: readonly (readonly ScriptedDelivery[])[] = [
  [d(0), d(1), d(4), d(0), d(2), d(1)],
  [d(1), d(4), d(1, 0), d(0, 1, "wide"), d(6), d(0), d(1)],
  [d(0), d(0), d(0, 0, null, true, "caught"), d(1), d(4), d(0)],
  [d(2), d(1), d(6), d(1), d(0, 1, "legbye"), d(4)],
  [d(1), d(0), d(4), d(0, 1, "noball"), d(6), d(2), d(0, 0, null, true, "bowled")],
  [d(0), d(4), d(1), d(0, 1, "bye"), d(2), d(1)],
  [d(6), d(0), d(1), d(4), d(0, 0, null, true, "run_out", true), d(2)],
  [d(0), d(1), d(0), d(2), d(4), d(0)],
  [d(4), d(6), d(1), d(0, 1, "wide"), d(0), d(1), d(4)],
  [d(1), d(0, 0, null, true, "lbw"), d(0), d(2), d(1), d(6)],
];

export const MATCH_SCRIPTS: readonly (readonly ScriptedDelivery[])[] = Array.from(
  { length: 10 },
  (_, scriptIndex) => {
    const balls: ScriptedDelivery[] = [];
    for (let overOffset = 0; overOffset < 5; overOffset += 1) {
      const pattern =
        OVER_PATTERNS[(scriptIndex + overOffset) % OVER_PATTERNS.length]!;
      balls.push(...pattern);
    }
    return balls;
  },
);

export function getScriptedDelivery(
  cycle: number,
  innings: 1 | 2,
  deliveryIndex: number,
): ScriptedDelivery {
  const scriptIdx = (cycle + (innings === 2 ? 3 : 0)) % MATCH_SCRIPTS.length;
  const script = MATCH_SCRIPTS[scriptIdx]!;
  return script[deliveryIndex % script.length]!;
}

export function getBattingSquad(innings: 1 | 2): readonly string[] {
  return innings === 1 ? TEAM_A_BATTERS : TEAM_B_BATTERS;
}

export function getBowlingSquad(innings: 1 | 2): readonly string[] {
  return innings === 1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;
}

export function buildTemplateCommentary(params: {
  bowler: string;
  striker: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  playerOut: string | null;
}): string {
  const { bowler, striker, runsBat, extras, extraType, isWicket, wicketType, playerOut } =
    params;

  if (isWicket) {
    const dismissed = playerOut ?? striker;
    const how = wicketType ? wicketType.replace(/_/g, " ") : "out";
    return `WICKET! ${bowler} strikes — ${dismissed} is ${how}!`;
  }
  if (extraType === "wide") {
    return `${bowler} strays down the line, wide called (${extras} extra${extras === 1 ? "" : "s"}).`;
  }
  if (extraType === "noball") {
    const batNote = runsBat > 0 ? ` plus ${runsBat} off the bat` : "";
    return `No-ball from ${bowler}! Free hit coming up${batNote}.`;
  }
  if (extraType === "bye") {
    return `${striker} misses, batters scamper ${extras} bye${extras === 1 ? "" : "s"}.`;
  }
  if (extraType === "legbye") {
    return `Off the pads from ${striker}, ${extras} leg-bye${extras === 1 ? "" : "s"} taken.`;
  }
  if (runsBat === 6) {
    return `SIX! ${striker} launches ${bowler} cleanly over the ropes!`;
  }
  if (runsBat === 4) {
    return `FOUR! Crisp stroke by ${striker} off ${bowler} races to the fence.`;
  }
  if (runsBat === 0) {
    return `Dot ball. ${bowler} keeps it tight to ${striker}.`;
  }
  return `${striker} works ${bowler} for ${runsBat} run${runsBat === 1 ? "" : "s"}.`;
}
