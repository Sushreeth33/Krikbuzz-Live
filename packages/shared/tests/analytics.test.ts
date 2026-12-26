import { describe, expect, it } from "vitest";
import {
  computeFullInningsScorecards,
  computeMatchLeaders,
  computeWinProbability,
  groupBallsByOver,
  type AnalyticsBallInput,
  type MatchSquads,
} from "../src/index.js";

const makeBall = (
  overrides: Partial<AnalyticsBallInput>,
): AnalyticsBallInput => ({
  seq: 1,
  innings: 1,
  overNumber: 1,
  ballInOver: 1,
  isLegal: true,
  runsBat: 0,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "A1",
  nonStriker: "A2",
  bowler: "B1",
  ...overrides,
});

const SQUADS: MatchSquads = {
  teamA: [
    { name: "A1", role: "Batter", isCaptain: true },
    { name: "A2", role: "Batter", isKeeper: true },
    { name: "A3", role: "All-Rounder" },
    { name: "A4", role: "Bowler" },
  ],
  teamB: [
    { name: "B1", role: "Bowler", isCaptain: true },
    { name: "B2", role: "Batter", isKeeper: true },
    { name: "B3", role: "All-Rounder" },
    { name: "B4", role: "Bowler" },
  ],
};

describe("Shared Cricket Analytics Engine (@krikbuzz/shared)", () => {
  it("handles 0-ball initial state gracefully", () => {
    const prob = computeWinProbability([], {
      teamA: "Mumbai",
      teamB: "Bengaluru",
      currentInnings: 1,
      maxOvers: 5,
      target: null,
    });
    expect(prob).toEqual({
      team1Pct: 50,
      team2Pct: 50,
      battingTeamPct: 50,
      bowlingTeamPct: 50,
      favoredTeam: "even",
    });

    expect(groupBallsByOver([], 1)).toEqual([]);

    const cards = computeFullInningsScorecards([], SQUADS, "Mumbai", "Bengaluru");
    expect(cards.firstInnings).toBeNull();
    expect(cards.secondInnings).toBeNull();

    const leaders = computeMatchLeaders([], "Mumbai", "Bengaluru");
    expect(leaders.mostRuns).toEqual([]);
    expect(leaders.mostWickets).toEqual([]);
    expect(leaders.bestBowlingFigures).toEqual([]);
    expect(leaders.highestStrikeRate).toEqual([]);
    expect(leaders.mostBoundaries).toEqual([]);
  });

  it("computes 1st-innings, 2nd-innings, chase win (100/0), bowling win (100/0), and exact tie (50/50)", () => {
    // Strong 1st innings start -> team1 favored, clamped to 5..95
    const strongInn1 = computeWinProbability(
      [
        makeBall({ seq: 1, runsBat: 6 }),
        makeBall({ seq: 2, runsBat: 6 }),
        makeBall({ seq: 3, runsBat: 4 }),
      ],
      { teamA: "T1", teamB: "T2", currentInnings: 1, maxOvers: 5, target: null },
    );
    expect(strongInn1.team1Pct + strongInn1.team2Pct).toBe(100);
    expect(strongInn1.team1Pct).toBeGreaterThan(50);
    expect(strongInn1.team1Pct).toBeLessThanOrEqual(95);
    expect(strongInn1.favoredTeam).toBe("T1");

    // 2nd innings chase completed -> 100/0 for team2
    const chaseWon = computeWinProbability(
      [makeBall({ seq: 10, innings: 2, runsBat: 6, striker: "B2", nonStriker: "B3", bowler: "A4" })],
      { teamA: "T1", teamB: "T2", currentInnings: 2, maxOvers: 5, target: 6 },
    );
    expect(chaseWon.team2Pct).toBe(100);
    expect(chaseWon.team1Pct).toBe(0);
    expect(chaseWon.favoredTeam).toBe("T2");

    // 2nd innings overs done short of target -> 100/0 for team1
    const thirtyDots = Array.from({ length: 30 }, (_, i) =>
      makeBall({
        seq: i + 1,
        innings: 2,
        overNumber: Math.floor(i / 6) + 1,
        ballInOver: (i % 6) + 1,
        runsBat: 0,
        striker: "B2",
        nonStriker: "B3",
        bowler: "A4",
      }),
    );
    const bowlingWon = computeWinProbability(thirtyDots, {
      teamA: "T1",
      teamB: "T2",
      currentInnings: 2,
      maxOvers: 5,
      target: 10,
    });
    expect(bowlingWon.team1Pct).toBe(100);
    expect(bowlingWon.team2Pct).toBe(0);
    expect(bowlingWon.favoredTeam).toBe("T1");

    // 2nd innings exact tie when overs done (totalRuns === target - 1) -> 50/50
    const tieBalls = [...thirtyDots];
    tieBalls[29] = { ...tieBalls[29]!, runsBat: 4 };
    const tied = computeWinProbability(tieBalls, {
      teamA: "T1",
      teamB: "T2",
      currentInnings: 2,
      maxOvers: 5,
      target: 5,
    });
    expect(tied.team1Pct).toBe(50);
    expect(tied.team2Pct).toBe(50);
    expect(tied.favoredTeam).toBe("even");
  });

  it("groups deliveries by over keeping wides and no-balls inside the same over", () => {
    const balls: AnalyticsBallInput[] = [
      makeBall({ seq: 1, overNumber: 1, ballInOver: 1, runsBat: 4 }),
      makeBall({
        seq: 2,
        overNumber: 1,
        ballInOver: 1,
        isLegal: false,
        extraType: "wide",
        extras: 1,
      }),
      makeBall({
        seq: 3,
        overNumber: 1,
        ballInOver: 1,
        isLegal: false,
        extraType: "noball",
        extras: 1,
        runsBat: 6,
      }),
      makeBall({ seq: 4, overNumber: 1, ballInOver: 2, runsBat: 0 }),
      makeBall({
        seq: 5,
        overNumber: 1,
        ballInOver: 3,
        extraType: "bye",
        extras: 1,
      }),
      makeBall({
        seq: 6,
        overNumber: 1,
        ballInOver: 4,
        extraType: "legbye",
        extras: 1,
      }),
      makeBall({ seq: 7, overNumber: 1, ballInOver: 5, runsBat: 2 }),
      makeBall({
        seq: 8,
        overNumber: 1,
        ballInOver: 6,
        runsBat: 0,
        isWicket: true,
        wicketType: "bowled",
        playerOut: "A1",
      }),
    ];

    const grouped = groupBallsByOver(balls, 1);
    expect(grouped).toHaveLength(1);
    const over1 = grouped[0]!;
    expect(over1.isComplete).toBe(true);
    expect(over1.runsInOver).toBe(16);
    expect(over1.wicketsInOver).toBe(1);
    expect(over1.balls.map((b) => b.label)).toEqual([
      "4",
      "Wd",
      "Nb",
      "0",
      "B",
      "Lb",
      "2",
      "W",
    ]);
    expect(over1.scoreAtEnd).toEqual({ runs: 16, wickets: 1, overs: "1.0" });
    expect(over1.battersAtEnd).toHaveLength(1);
    expect(over1.battersAtEnd[0]!.name).toBe("A2");
  });

  it("computes full scorecards with extras, non-striker run-out, didNotBat, partnerships, and maidens", () => {
    const balls: AnalyticsBallInput[] = [
      // Over 1: A1 hits 4, then non-striker A2 is run out (no bowler wicket!), byes excluded from bowler runs
      makeBall({ seq: 1, overNumber: 1, ballInOver: 1, runsBat: 4, striker: "A1", nonStriker: "A2", bowler: "B1" }),
      makeBall({
        seq: 2,
        overNumber: 1,
        ballInOver: 2,
        runsBat: 0,
        extraType: "bye",
        extras: 2,
        striker: "A1",
        nonStriker: "A2",
        bowler: "B1",
      }),
      makeBall({
        seq: 3,
        overNumber: 1,
        ballInOver: 3,
        runsBat: 1,
        isWicket: true,
        wicketType: "run_out",
        playerOut: "A2",
        striker: "A1",
        nonStriker: "A2",
        bowler: "B1",
      }),
      makeBall({ seq: 4, overNumber: 1, ballInOver: 4, runsBat: 0, striker: "A3", nonStriker: "A1", bowler: "B1" }),
      makeBall({ seq: 5, overNumber: 1, ballInOver: 5, runsBat: 0, striker: "A3", nonStriker: "A1", bowler: "B1" }),
      makeBall({ seq: 6, overNumber: 1, ballInOver: 6, runsBat: 6, striker: "A3", nonStriker: "A1", bowler: "B1" }),
      // Over 2: B4 bowls a maiden over (6 dots)
      ...Array.from({ length: 6 }, (_, i) =>
        makeBall({
          seq: 7 + i,
          overNumber: 2,
          ballInOver: i + 1,
          runsBat: 0,
          striker: "A1",
          nonStriker: "A3",
          bowler: "B4",
        }),
      ),
    ];

    const { firstInnings, secondInnings } = computeFullInningsScorecards(
      balls,
      SQUADS,
      "Mumbai",
      "Bengaluru",
    );
    expect(secondInnings).toBeNull();
    expect(firstInnings).not.toBeNull();

    const inn1 = firstInnings!;
    expect(inn1.totalRuns).toBe(13);
    expect(inn1.wickets).toBe(1);
    expect(inn1.extras).toEqual({
      total: 2,
      wides: 0,
      noBalls: 0,
      byes: 2,
      legByes: 0,
    });
    expect(inn1.didNotBat).toEqual(["A4"]);
    expect(inn1.fallOfWickets).toEqual([
      { wicketNumber: 1, score: 7, over: "0.3", batterName: "A2" },
    ]);
    expect(inn1.partnerships).toHaveLength(2);
    expect(inn1.partnerships[0]).toEqual({
      wicketNumber: 1,
      batter1: "A1",
      batter2: "A2",
      batter1Runs: 5,
      batter1Balls: 3,
      batter2Runs: 0,
      batter2Balls: 0,
      runs: 7,
      balls: 3,
      isUnbroken: false,
    });
    expect(inn1.partnerships[1]).toEqual({
      wicketNumber: 2,
      batter1: "A3",
      batter2: "A1",
      batter1Runs: 6,
      batter1Balls: 3,
      batter2Runs: 0,
      batter2Balls: 6,
      runs: 6,
      balls: 9,
      isUnbroken: true,
    });

    const a2 = inn1.batters.find((b) => b.name === "A2")!;
    expect(a2.dismissalText).toBe("run out (B4)");

    const b1 = inn1.bowlers.find((b) => b.name === "B1")!;
    expect(b1.wickets).toBe(0); // Run-out excluded
    expect(b1.runs).toBe(11); // Byes excluded (13 - 2)
    expect(b1.maidens).toBe(0);

    const b4 = inn1.bowlers.find((b) => b.name === "B4")!;
    expect(b4.maidens).toBe(1);
    expect(b4.runs).toBe(0);
    expect(b4.overs).toBe("1.0");
  });

  it("formats all authentic cricket dismissal texts deterministically", () => {
    const squad: MatchSquads = {
      teamA: [
        { name: "Bat1", role: "Batter" },
        { name: "Bat2", role: "Batter" },
        { name: "Bat3", role: "Batter" },
        { name: "Bat4", role: "Batter" },
        { name: "Bat5", role: "Batter" },
        { name: "Bat6", role: "Batter" },
        { name: "Bat7", role: "Batter" },
      ],
      teamB: [
        { name: "Bowl1", role: "Bowler" },
        { name: "KeeperX", role: "Batter", isKeeper: true },
        { name: "FielderY", role: "Batter" },
      ],
    };

    const balls: AnalyticsBallInput[] = [
      // c FielderY b Bowl1 (explicit fielder)
      makeBall({ seq: 1, striker: "Bat1", nonStriker: "Bat2", bowler: "Bowl1", isWicket: true, wicketType: "caught", playerOut: "Bat1", fielder: "FielderY" }),
      // c & b Bowl1 (fielder is bowler)
      makeBall({ seq: 2, striker: "Bat2", nonStriker: "Bat3", bowler: "Bowl1", isWicket: true, wicketType: "caught", playerOut: "Bat2", fielder: "Bowl1" }),
      // run out (FielderY) on non-striker
      makeBall({ seq: 3, striker: "Bat3", nonStriker: "Bat4", bowler: "Bowl1", isWicket: true, wicketType: "run_out", playerOut: "Bat4", fielder: "FielderY" }),
      // st †KeeperX b Bowl1 (auto-resolves WK from squads)
      makeBall({ seq: 4, striker: "Bat3", nonStriker: "Bat5", bowler: "Bowl1", isWicket: true, wicketType: "stumped", playerOut: "Bat3" }),
      // lbw b Bowl1
      makeBall({ seq: 5, striker: "Bat5", nonStriker: "Bat6", bowler: "Bowl1", isWicket: true, wicketType: "lbw", playerOut: "Bat5" }),
      // b Bowl1
      makeBall({ seq: 6, striker: "Bat6", nonStriker: "Bat7", bowler: "Bowl1", isWicket: true, wicketType: "bowled", playerOut: "Bat6" }),
    ];

    const { firstInnings } = computeFullInningsScorecards(balls, squad, "A", "B");
    const byName = new Map(firstInnings!.batters.map((b) => [b.name, b.dismissalText]));

    expect(byName.get("Bat1")).toBe("c FielderY b Bowl1");
    expect(byName.get("Bat2")).toBe("c & b Bowl1");
    expect(byName.get("Bat4")).toBe("run out (FielderY)");
    expect(byName.get("Bat3")).toBe("st †KeeperX b Bowl1");
    expect(byName.get("Bat5")).toBe("lbw b Bowl1");
    expect(byName.get("Bat6")).toBe("b Bowl1");
    expect(byName.get("Bat7")).toBe("not out");
  });

  it("ranks match leaders across both innings", () => {
    const balls: AnalyticsBallInput[] = [
      // Innings 1 (Team A bats)
      makeBall({ seq: 1, innings: 1, runsBat: 6, striker: "A1", nonStriker: "A2", bowler: "B1" }),
      makeBall({ seq: 2, innings: 1, runsBat: 4, striker: "A1", nonStriker: "A2", bowler: "B1" }),
      makeBall({
        seq: 3,
        innings: 1,
        runsBat: 0,
        isWicket: true,
        wicketType: "bowled",
        playerOut: "A1",
        striker: "A1",
        nonStriker: "A2",
        bowler: "B1",
      }),
      // Innings 2 (Team B bats)
      makeBall({ seq: 4, innings: 2, runsBat: 6, striker: "B2", nonStriker: "B3", bowler: "A4" }),
      makeBall({ seq: 5, innings: 2, runsBat: 6, striker: "B2", nonStriker: "B3", bowler: "A4" }),
      makeBall({ seq: 6, innings: 2, runsBat: 4, striker: "B2", nonStriker: "B3", bowler: "A4" }),
    ];

    const leaders = computeMatchLeaders(balls, "Mumbai", "Bengaluru");
    expect(leaders.mostRuns[0]!.name).toBe("B2");
    expect(leaders.mostRuns[0]!.team).toBe("Bengaluru");
    expect(leaders.mostRuns[0]!.runs).toBe(16);

    expect(leaders.mostWickets[0]!.name).toBe("B1");
    expect(leaders.mostWickets[0]!.team).toBe("Bengaluru");
    expect(leaders.mostWickets[0]!.wickets).toBe(1);

    expect(leaders.bestBowlingFigures[0]!.name).toBe("B1");
    expect(leaders.highestStrikeRate[0]!.name).toBe("B2");
    expect(leaders.mostBoundaries[0]!.name).toBe("B2");
    expect(leaders.mostBoundaries[0]!.sixes).toBe(2);
    expect(leaders.mostBoundaries[0]!.fours).toBe(1);
  });
});
