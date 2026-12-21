import { describe, expect, it } from "vitest";
import {
  computeNextStrike,
  computeRunRate,
  computeScorecard,
  formatOvers,
  getBucketForRuns,
  isInningsComplete,
  scorePrediction,
  type CricketBallInput,
} from "../src/index.js";

const ball = (overrides: Partial<CricketBallInput>): CricketBallInput => ({
  seq: 1,
  innings: 1,
  overNumber: 1,
  runsBat: 0,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "Batter A",
  nonStriker: "Batter B",
  bowler: "Bowler X",
  ...overrides,
});

describe("Cricket Rules Engine (@krikbuzz/shared)", () => {
  it("formats overs strictly from legal balls only", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(7)).toBe("1.1");
    expect(formatOvers(30)).toBe("5.0");
  });

  it("handles wides and no-balls without advancing overs or balls faced (for wides)", () => {
    const scorecard = computeScorecard([
      ball({ seq: 1, extraType: "wide", extras: 1, runsBat: 0 }),
      ball({ seq: 2, extraType: "noball", extras: 1, runsBat: 4 }),
      ball({ seq: 3, extraType: null, extras: 0, runsBat: 2 }),
    ]);

    expect(scorecard.totalRuns).toBe(8);
    expect(scorecard.legalBalls).toBe(1);
    expect(scorecard.overs).toBe("0.1");
    expect(scorecard.extrasBreakdown.wide).toBe(1);
    expect(scorecard.extrasBreakdown.noball).toBe(1);
    expect(scorecard.runRate).toBe(48);

    const batterA = scorecard.batters.find((b) => b.name === "Batter A")!;
    expect(batterA.runs).toBe(6);
    expect(batterA.ballsFaced).toBe(2); // noball + legal ball; wide excluded
    expect(batterA.fours).toBe(1);

    const bowlerX = scorecard.bowlers.find((b) => b.name === "Bowler X")!;
    expect(bowlerX.legalBalls).toBe(1);
    expect(bowlerX.runsConceded).toBe(8); // wides & no-balls charged to bowler
  });

  it("excludes byes and leg-byes from bowler runs conceded", () => {
    const scorecard = computeScorecard([
      ball({ seq: 1, extraType: "bye", extras: 2, runsBat: 0 }),
      ball({ seq: 2, extraType: "legbye", extras: 1, runsBat: 0 }),
      ball({ seq: 3, extraType: null, extras: 0, runsBat: 1 }),
    ]);

    expect(scorecard.totalRuns).toBe(4);
    expect(scorecard.legalBalls).toBe(3);
    expect(scorecard.overs).toBe("0.3");
    const bowlerX = scorecard.bowlers.find((b) => b.name === "Bowler X")!;
    expect(bowlerX.runsConceded).toBe(1);
  });

  it("credits non-striker run-out to player_out and does NOT credit the bowler", () => {
    const scorecard = computeScorecard([
      ball({
        seq: 1,
        runsBat: 1,
        isWicket: true,
        wicketType: "run_out",
        playerOut: "Batter B",
      }),
      ball({
        seq: 2,
        runsBat: 0,
        isWicket: true,
        wicketType: "bowled",
        playerOut: "Batter A",
      }),
    ]);

    expect(scorecard.wickets).toBe(2);
    const batterA = scorecard.batters.find((b) => b.name === "Batter A")!;
    const batterB = scorecard.batters.find((b) => b.name === "Batter B")!;
    expect(batterB.isOut).toBe(true);
    expect(batterB.dismissal).toBe("run_out");
    expect(batterA.isOut).toBe(true);
    expect(batterA.dismissal).toBe("bowled");

    const bowlerX = scorecard.bowlers.find((b) => b.name === "Bowler X")!;
    expect(bowlerX.wickets).toBe(1); // Only bowled counts, not run-out
  });

  it("rotates strike on odd runs, end of over, and replaces non-striker on run-out", () => {
    // Odd run mid-over swaps ends
    expect(
      computeNextStrike({
        striker: "A",
        nonStriker: "B",
        runsBat: 1,
        extras: 0,
        extraType: null,
        isLegal: true,
        legalBallsInOverAfter: 3,
        isWicket: false,
        playerOut: null,
      }),
    ).toEqual({ striker: "B", nonStriker: "A" });

    // Odd run on 6th legal ball swaps twice -> same batter keeps strike
    expect(
      computeNextStrike({
        striker: "A",
        nonStriker: "B",
        runsBat: 1,
        extras: 0,
        extraType: null,
        isLegal: true,
        legalBallsInOverAfter: 6,
        isWicket: false,
        playerOut: null,
      }),
    ).toEqual({ striker: "A", nonStriker: "B" });

    // Non-striker run-out brings new batter into non-striker end
    expect(
      computeNextStrike({
        striker: "A",
        nonStriker: "B",
        runsBat: 0,
        extras: 0,
        extraType: null,
        isLegal: true,
        legalBallsInOverAfter: 2,
        isWicket: true,
        playerOut: "B",
        nextBatter: "C",
      }),
    ).toEqual({ striker: "A", nonStriker: "C" });
  });

  it("detects target chased, all out, and overs done accurately", () => {
    expect(
      isInningsComplete({
        totalRuns: 52,
        wickets: 2,
        legalBalls: 14,
        maxOvers: 5,
        target: 52,
      }),
    ).toEqual({ complete: true, reason: "target_chased" });

    expect(
      isInningsComplete({
        totalRuns: 28,
        wickets: 10,
        legalBalls: 11,
        maxOvers: 5,
        target: null,
      }),
    ).toEqual({ complete: true, reason: "all_out" });

    expect(
      isInningsComplete({
        totalRuns: 45,
        wickets: 4,
        legalBalls: 30,
        maxOvers: 5,
        target: 50,
      }),
    ).toEqual({ complete: true, reason: "overs_done" });

    expect(
      isInningsComplete({
        totalRuns: 45,
        wickets: 4,
        legalBalls: 29,
        maxOvers: 5,
        target: 50,
      }),
    ).toEqual({ complete: false, reason: null });
  });

  it("computes partial over summaries and run rate accurately", () => {
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(15, 9)).toBe(10);

    const scorecard = computeScorecard(
      [
        ball({ seq: 1, overNumber: 1, runsBat: 6 }),
        ball({ seq: 2, overNumber: 1, runsBat: 4 }),
        ball({ seq: 3, overNumber: 1, runsBat: 2 }),
      ],
      { maxOvers: 5, target: 12 },
    );

    expect(scorecard.isComplete).toBe(true);
    expect(scorecard.completionReason).toBe("target_chased");
    expect(scorecard.overSummaries).toHaveLength(1);
    expect(scorecard.overSummaries[0]).toEqual({
      overNumber: 1,
      runs: 12,
      wickets: 0,
      legalBalls: 3,
      complete: false,
      bucket: "11+",
    });
  });

  it("scores prediction buckets: 10 exact, 3 adjacent either side, 0 opposite", () => {
    expect(getBucketForRuns(0)).toBe("0-5");
    expect(getBucketForRuns(5)).toBe("0-5");
    expect(getBucketForRuns(6)).toBe("6-10");
    expect(getBucketForRuns(10)).toBe("6-10");
    expect(getBucketForRuns(11)).toBe("11+");

    expect(scorePrediction("0-5", 3)).toBe(10);
    expect(scorePrediction("0-5", 8)).toBe(3);
    expect(scorePrediction("0-5", 14)).toBe(0);

    expect(scorePrediction("6-10", 2)).toBe(3);
    expect(scorePrediction("6-10", 7)).toBe(10);
    expect(scorePrediction("6-10", 12)).toBe(3);

    expect(scorePrediction("11+", 4)).toBe(0);
    expect(scorePrediction("11+", 9)).toBe(3);
    expect(scorePrediction("11+", 18)).toBe(10);
  });
});
