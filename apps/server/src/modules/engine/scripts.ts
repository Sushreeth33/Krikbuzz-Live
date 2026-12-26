import type { ExtraType, MatchSquads, SquadPlayer } from "@krikbuzz/shared";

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

const TEAM_A_SQUAD: readonly SquadPlayer[] = [
  { name: "Rohit Verma", role: "Batter", isCaptain: true },
  { name: "Ishaan Nair", role: "Batter", isKeeper: true },
  { name: "Virat Menon", role: "Batter" },
  { name: "Surya Iyer", role: "Batter" },
  { name: "Hardik Rao", role: "All-Rounder" },
  { name: "Rishabh Jain", role: "Batter" },
  { name: "Ravindra Gill", role: "All-Rounder" },
  { name: "Axar Kulkarni", role: "All-Rounder" },
  { name: "Shardul Joshi", role: "All-Rounder" },
  { name: "Jasprit Desai", role: "Bowler" },
  { name: "Arshdeep Sethi", role: "Bowler" },
];

const TEAM_B_SQUAD: readonly SquadPlayer[] = [
  { name: "Shubman Kapoor", role: "Batter", isCaptain: true },
  { name: "KL Sharma", role: "Batter", isKeeper: true },
  { name: "Shreyas Patil", role: "Batter" },
  { name: "Rinku Bose", role: "Batter" },
  { name: "Sanju Reddy", role: "Batter" },
  { name: "Krunal Bhat", role: "All-Rounder" },
  { name: "Deepak Chahal", role: "All-Rounder" },
  { name: "Bhuvneshwar Das", role: "Bowler" },
  { name: "Mohammed Siraj", role: "Bowler" },
  { name: "Yuzvendra Rawat", role: "Bowler" },
  { name: "Umran Malik", role: "Bowler" },
];

const TEAM_A_BENCH: readonly SquadPlayer[] = [
  { name: "Prithvi Rao", role: "Batter" },
  { name: "Tilak Varma", role: "All-Rounder" },
  { name: "Dhruv Jurel", role: "Batter", isKeeper: true },
  { name: "Avesh Khan", role: "Bowler" },
];

const TEAM_B_BENCH: readonly SquadPlayer[] = [
  { name: "Devdutt Nair", role: "Batter" },
  { name: "Washington Sundar", role: "All-Rounder" },
  { name: "Jitesh Sharma", role: "Batter", isKeeper: true },
  { name: "Mukesh Kumar", role: "Bowler" },
  { name: "Harshit Rana", role: "Bowler" },
];

const VENUES: readonly { venue: string; pitchNote: string }[] = [
  {
    venue: "Wankhede Stadium, Mumbai",
    pitchNote: "True bounce and fast outfield; favors strokeplay under lights.",
  },
  {
    venue: "M. Chinnaswamy Stadium, Bengaluru",
    pitchNote: "Short boundaries with even pace; expect high-scoring overs.",
  },
  {
    venue: "M. A. Chidambaram Stadium, Chennai",
    pitchNote: "Slightly two-paced track; spinners get grip through the middle.",
  },
  {
    venue: "Rajiv Gandhi Intl Stadium, Hyderabad",
    pitchNote: "Good batting surface early; subtle seam movement with the new ball.",
  },
];

/**
 * Deterministic match metadata for the Match Info tab (additive to GET /api/matches/:id).
 */
export function getMatchMetadata(
  matchId: string,
  teamA: string,
  teamB: string,
  cycle: number,
): {
  toss: string;
  venue: string;
  pitchNote: string;
  squads: MatchSquads;
} {
  const isSandbox = matchId === "sandbox";
  const venueEntry = isSandbox
    ? VENUES[2]!
    : VENUES[(Math.max(1, cycle) - 1) % VENUES.length]!;

  return {
    toss: `${teamA} won the toss and elected to bat first`,
    venue: venueEntry.venue,
    pitchNote: venueEntry.pitchNote,
    squads: {
      teamA: TEAM_A_SQUAD.map((p) => ({ ...p })),
      teamB: TEAM_B_SQUAD.map((p) => ({ ...p })),
      benchA: TEAM_A_BENCH.map((p) => ({ ...p })),
      benchB: TEAM_B_BENCH.map((p) => ({ ...p })),
    },
  };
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
    return `No-ball from ${bowler}! ${extras} extra${extras === 1 ? "" : "s"}${batNote}.`;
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
