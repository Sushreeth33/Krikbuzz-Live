import { describe, expect, it } from "vitest";
import type { MatchSnapshot, Scorecard } from "../src/types";
import { formatLiveDocumentTitle } from "../src/hooks/useLiveDocumentTitle";

function makeSnapshot(overrides: {
  innings?: 1 | 2;
  scorecard?: Partial<Scorecard>;
}): MatchSnapshot {
  const innings = overrides.innings ?? 1;
  return {
    match: {
      id: "demo",
      title: "Mumbai Mavericks vs Bengaluru Strikers",
      teamA: "Mumbai Mavericks",
      teamB: "Bengaluru Strikers",
      status: "live",
      maxOvers: 5,
      cycle: 1,
      currentInnings: innings,
      currentOver: 1,
      currentLegalBall: 0,
      target: overrides.scorecard?.target ?? null,
      latestSeq: 1,
    },
    cycle: 1,
    lastSeq: 1,
    scorecard: {
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: 0,
      requiredRunRate: null,
      runsNeeded: null,
      target: null,
      maxOvers: 5,
      extrasTotal: 0,
      extrasBreakdown: { wide: 0, noball: 0, bye: 0, legbye: 0 },
      fours: 0,
      sixes: 0,
      batters: [],
      bowlers: [],
      fallOfWickets: [],
      overSummaries: [],
      currentStriker: null,
      currentNonStriker: null,
      currentBowler: null,
      isComplete: false,
      completionReason: null,
      ...overrides.scorecard,
    },
    recentBalls: [],
    openWindow: null,
    latestInningsSummary: null,
  };
}

describe("formatLiveDocumentTitle", () => {
  it("returns default title during loading and before first ball", () => {
    expect(formatLiveDocumentTitle(null)).toBe("Krikbuzz Live");
    expect(formatLiveDocumentTitle(makeSnapshot({}))).toBe("Krikbuzz Live");
  });

  it("formats 1st innings active/paused score", () => {
    const snap = makeSnapshot({
      innings: 1,
      scorecard: { totalRuns: 52, wickets: 2, legalBalls: 27, overs: "4.3" },
    });
    expect(formatLiveDocumentTitle(snap)).toBe(
      "MM 52/2 (4.3) · Krikbuzz Live",
    );
  });

  it("formats 2nd innings chase with runs needed", () => {
    const snap = makeSnapshot({
      innings: 2,
      scorecard: {
        totalRuns: 46,
        wickets: 1,
        legalBalls: 21,
        overs: "3.3",
        target: 57,
        runsNeeded: 11,
      },
    });
    expect(formatLiveDocumentTitle(snap)).toBe(
      "BS 46/1 (3.3) · Need 11 · Krikbuzz Live",
    );
  });

  it("formats completed match results (chase win, defending win, tie)", () => {
    expect(
      formatLiveDocumentTitle(
        makeSnapshot({
          innings: 2,
          scorecard: {
            totalRuns: 58,
            wickets: 1,
            legalBalls: 26,
            overs: "4.2",
            target: 57,
            isComplete: true,
          },
        }),
      ),
    ).toBe("BS won by 9 wkts · Krikbuzz Live");

    expect(
      formatLiveDocumentTitle(
        makeSnapshot({
          innings: 2,
          scorecard: {
            totalRuns: 52,
            wickets: 5,
            legalBalls: 30,
            overs: "5.0",
            target: 57,
            isComplete: true,
          },
        }),
      ),
    ).toBe("MM won by 4 runs · Krikbuzz Live");

    expect(
      formatLiveDocumentTitle(
        makeSnapshot({
          innings: 2,
          scorecard: {
            totalRuns: 56,
            wickets: 4,
            legalBalls: 30,
            overs: "5.0",
            target: 57,
            isComplete: true,
          },
        }),
      ),
    ).toBe("Match Tied · Krikbuzz Live");
  });
});
