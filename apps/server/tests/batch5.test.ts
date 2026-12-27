import { describe, expect, it, vi } from "vitest";
import type { BallRecord, MatchRecord } from "@krikbuzz/shared";
import {
  answerMatchQuestion,
  UNKNOWN_REFUSAL,
  type AskIntentCache,
} from "../src/modules/ai/ask.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";
import { upgradeBallCommentary } from "../src/modules/ai/commentary.js";
import {
  generateAndPersistInningsSummary,
  type InningsSummaryRecord,
} from "../src/modules/ai/summary.js";
import {
  getClusterViewerCount,
  verifyGeneratedNumbers,
  type ClusterCountRedisLike,
} from "../src/modules/ai/grounding.js";

const MATCH_INN2: MatchRecord = {
  id: "demo",
  teamA: "Mumbai Mavericks",
  teamB: "Bengaluru Strikers",
  status: "live",
  cycle: 1,
  currentInnings: 2,
  currentOver: 2,
  currentLegalBall: 2,
  latestSeq: 12,
  maxOvers: 5,
  target: 35,
  openCycle: 1,
  openInnings: 2,
  openOver: 3,
};

const makeBall = (overrides: Partial<BallRecord>): BallRecord => ({
  matchId: "demo",
  cycle: 1,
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
  striker: "Rohit Verma",
  nonStriker: "Ishaan Nair",
  bowler: "Bhuvneshwar Das",
  commentary: "Ball bowled.",
  commentarySource: "template",
  createdAt: new Date().toISOString(),
  ...overrides,
});

// Innings 1 (Mumbai Mavericks): 34/2 in 1.2 ov
//   Rohit Verma: 6, 6, 4, 4 = 20 runs off 4 balls (SR 500, 2 sixes, 2 fours)
//   Ishaan Nair: 6, 0(W) = 6 runs (1 six, 1st wicket)
//   Virat Menon: 6, 2(W) = 8 runs (1 six, 2nd wicket)
//   Total Mumbai sixes = 4, fours = 2, wickets lost = 2, score = 34/2
// Innings 2 (Bengaluru Strikers): 14/1 in 1.2 ov
//   Over 1: Shubman Kapoor 6, 0(W), KL Sharma 4, 0
//   Over 2 (current over): KL Sharma 4, 0
//   Total Bengaluru sixes = 1, fours = 2 (only 1 four in current over 2!), wickets lost = 1
const CYCLE_BALLS: BallRecord[] = [
  makeBall({ seq: 1, innings: 1, overNumber: 1, ballInOver: 1, striker: "Rohit Verma", nonStriker: "Ishaan Nair", runsBat: 6 }),
  makeBall({ seq: 2, innings: 1, overNumber: 1, ballInOver: 2, striker: "Rohit Verma", nonStriker: "Ishaan Nair", runsBat: 6 }),
  makeBall({ seq: 3, innings: 1, overNumber: 1, ballInOver: 3, striker: "Rohit Verma", nonStriker: "Ishaan Nair", runsBat: 4 }),
  makeBall({ seq: 4, innings: 1, overNumber: 1, ballInOver: 4, striker: "Rohit Verma", nonStriker: "Ishaan Nair", runsBat: 4 }),
  makeBall({ seq: 5, innings: 1, overNumber: 1, ballInOver: 5, striker: "Ishaan Nair", nonStriker: "Rohit Verma", runsBat: 6 }),
  makeBall({ seq: 6, innings: 1, overNumber: 1, ballInOver: 6, striker: "Ishaan Nair", nonStriker: "Rohit Verma", runsBat: 0, isWicket: true, wicketType: "bowled", playerOut: "Ishaan Nair" }),
  makeBall({ seq: 7, innings: 1, overNumber: 2, ballInOver: 1, striker: "Virat Menon", nonStriker: "Rohit Verma", runsBat: 6 }),
  makeBall({ seq: 8, innings: 1, overNumber: 2, ballInOver: 2, striker: "Virat Menon", nonStriker: "Rohit Verma", runsBat: 2, isWicket: true, wicketType: "run_out", playerOut: "Virat Menon" }),
  // Innings 2
  makeBall({ seq: 9, innings: 2, overNumber: 1, ballInOver: 1, striker: "Shubman Kapoor", nonStriker: "KL Sharma", bowler: "Jasprit Desai", runsBat: 6 }),
  makeBall({ seq: 10, innings: 2, overNumber: 1, ballInOver: 2, striker: "Shubman Kapoor", nonStriker: "KL Sharma", bowler: "Jasprit Desai", runsBat: 0, isWicket: true, wicketType: "caught", playerOut: "Shubman Kapoor" }),
  makeBall({ seq: 11, innings: 2, overNumber: 2, ballInOver: 1, striker: "KL Sharma", nonStriker: "Shreyas Patil", bowler: "Arshdeep Sethi", runsBat: 4 }),
  makeBall({ seq: 12, innings: 2, overNumber: 2, ballInOver: 2, striker: "KL Sharma", nonStriker: "Shreyas Patil", bowler: "Arshdeep Sethi", runsBat: 0 }),
];

const INN2_BALLS = CYCLE_BALLS.filter((b) => b.innings === 2);
const NO_GEMINI: GeminiClient = {
  isConfigured: false,
  modelChain: [],
  generateJson: vi.fn(),
};

describe("Batch 5: Scoped Ask AI, Roster Guards, Cluster AI Gate & Numeric Grounding", () => {
  it("resolves dynamic team scope: Mumbai sixes and wickets lost return Mumbai's stats, not Bengaluru's", async () => {
    const sixes = await answerMatchQuestion({
      question: "How many sixes has Mumbai hit?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(sixes.intent).toBe("sixes_count");
    expect(sixes.answer).toContain("Mumbai Mavericks");
    expect(sixes.answer).toContain("4 sixes");

    const wkts = await answerMatchQuestion({
      question: "How many wickets has Mumbai lost?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(wkts.intent).toBe("wickets_lost");
    expect(wkts.answer).toContain("Mumbai Mavericks");
    expect(wkts.answer).toContain("2 wickets");
  });

  it("reports unknown players not in this match's lineup instead of falling back to team total", async () => {
    const res = await answerMatchQuestion({
      question: "How many sixes did Kohli hit?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(res.intent).toBe("unknown");
    expect(res.answer).toMatch(/kohli.*not in this match/i);
  });

  it("honors over scope (fours in this over) and innings scope (score in innings 1)", async () => {
    const overFours = await answerMatchQuestion({
      question: "How many fours in this over?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(overFours.intent).toBe("fours_count");
    expect(overFours.answer).toContain("over 2");
    expect(overFours.answer).toContain("1 four");

    const inn1Score = await answerMatchQuestion({
      question: "What's the score in innings 1?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(inn1Score.intent).toBe("score");
    expect(inn1Score.answer).toContain("Mumbai Mavericks");
    expect(inn1Score.answer).toContain("34/2");
  });

  it("refuses historical/external IPL queries as out of scope before broad regexes", async () => {
    for (const q of [
      "IPL history of sixes",
      "What is the all time record for most runs?",
      "Who hit the most sixes last season?",
    ]) {
      const res = await answerMatchQuestion({
        question: q,
        match: MATCH_INN2,
        inningsBalls: INN2_BALLS,
        cycleBalls: CYCLE_BALLS,
        gemini: NO_GEMINI,
      });
      expect(res.intent, q).toBe("unknown");
      expect(res.answer, q).toBe(UNKNOWN_REFUSAL);
    }
  });

  it("returns match-wide batter stats across innings and scopes top_scorer accurately", async () => {
    const rohitSr = await answerMatchQuestion({
      question: "What is Rohit Verma's strike rate?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(rohitSr.intent).toBe("batter_stats");
    expect(rohitSr.answer).toContain("Rohit Verma");
    expect(rohitSr.answer).toContain("20 runs");
    expect(rohitSr.answer).toContain("SR 500");

    // Current innings top scorer is Shubman Kapoor (6), NOT Rohit Verma (20)
    const currTop = await answerMatchQuestion({
      question: "Top scorer in this innings",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(currTop.intent).toBe("top_scorer");
    expect(currTop.answer).toContain("Shubman Kapoor");

    // Unscoped match-wide top scorer is Rohit Verma (20)
    const matchTop = await answerMatchQuestion({
      question: "Top scorer",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(matchTop.intent).toBe("top_scorer");
    expect(matchTop.answer).toContain("Rohit Verma");
  });

  it("routes win probability and balls left deterministically with zero Gemini key", async () => {
    const wp = await answerMatchQuestion({
      question: "Who is winning?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(wp.intent).toBe("win_probability");
    expect(wp.answer).toMatch(/win probability/i);
    expect(wp.answer).toContain("%");

    const ballsLeft = await answerMatchQuestion({
      question: "How many balls left?",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(ballsLeft.intent).toBe("balls_left");
    expect(ballsLeft.answer).toContain("26 balls");
  });

  it("never stores unknown classifications in intentCache", async () => {
    const setSpy = vi.fn(async () => {});
    const intentCache: AskIntentCache = {
      get: vi.fn(async () => null),
      set: setSpy,
    };
    const gemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite"],
      generateJson: vi.fn(async () => ({
        ok: true,
        safetyBlocked: false,
        text: JSON.stringify({ intent: "unknown" }),
      })),
    };

    const res = await answerMatchQuestion({
      question: "Explain quantum cricket physics",
      match: MATCH_INN2,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini,
      intentCache,
    });
    expect(res.intent).toBe("unknown");
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("sums cluster-wide viewer count from the ws:clients hash and ignores/prunes dead instances", async () => {
    const nowMs = 1_000_000;
    const hdel = vi.fn(async () => 1);
    const fakeRedis: ClusterCountRedisLike = {
      status: "ready",
      hset: vi.fn(async () => 1),
      hdel,
      hgetall: vi.fn(async () => ({
        "app-1": `0:${nowMs - 2_000}`,
        "app-2": `3:${nowMs - 1_000}`,
        "dead-app": `9:${nowMs - 20_000}`,
      })),
    };

    // Leader has 0 local sockets, live standby has 3, stale dead-app (20s old) is ignored & pruned!
    const total = await getClusterViewerCount(fakeRedis, 0, { nowMs, ttlSeconds: 15 });
    expect(total).toBe(3);
    expect(hdel).toHaveBeenCalledWith("ws:clients", "dead-app");

    // If Redis is unavailable, falls back to local count
    const downRedis: ClusterCountRedisLike = {
      status: "end",
      hset: vi.fn(),
      hdel: vi.fn(),
      hgetall: vi.fn(),
    };
    expect(await getClusterViewerCount(downRedis, 2)).toBe(2);
  });

  it("verifies generated numbers and discards hallucinated LLM commentary/summaries", async () => {
    expect(
      verifyGeneratedNumbers("Great boundary for 4 off 1.2!", new Set(["4", "1", "2", "1.2"])).valid,
    ).toBe(true);
    expect(
      verifyGeneratedNumbers("He smashed 99 runs to reach 142/6!", new Set(["4", "1", "2", "1.2"])),
    ).toEqual({
      valid: false,
      ungrounded: ["99", "142", "6"],
    });

    // Commentary discards hallucinated "99 runs"
    const ball = makeBall({ seq: 3, runsBat: 4, overNumber: 1, ballInOver: 3 });
    const store = {
      getCachedLine: async () => null,
      saveCachedLine: vi.fn(async () => {}),
      updateBallCommentary: vi.fn(async () => {}),
    };
    const publishEvent = vi.fn();
    const badCommentaryGemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite"],
      generateJson: vi.fn(async () => ({
        ok: true,
        safetyBlocked: false,
        text: JSON.stringify({
          en: "What a shot, moves the team to 142/6 after 99 runs!",
        }),
      })),
    };
    const commRes = await upgradeBallCommentary(ball, {
      store,
      gemini: badCommentaryGemini,
      publishEvent,
    });
    expect(commRes).toEqual({ updated: false, source: "skipped" });
    expect(store.updateBallCommentary).not.toHaveBeenCalled();

    // Summary discards hallucinated "142/6" and falls back to deterministic template
    let savedSummary: InningsSummaryRecord | null = null;
    const summaryStore = {
      getByCycleInnings: async () => null,
      saveIdempotent: async (input: Omit<InningsSummaryRecord, "createdAt">) => {
        savedSummary = { ...input, createdAt: new Date().toISOString() };
        return savedSummary;
      },
      listForCycle: async () => (savedSummary ? [savedSummary] : []),
    };
    const badSummaryGemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite"],
      generateJson: vi.fn(async () => ({
        ok: true,
        safetyBlocked: false,
        text: JSON.stringify({
          headline: "Mumbai smash 142/6 in a thriller",
          summary: "Mumbai scored 99 runs in the last over.",
          highlights: ["Invented 99 runs highlight."],
        }),
      })),
    };
    const result = await generateAndPersistInningsSummary({
      matchId: "demo",
      cycle: 1,
      innings: 1,
      teamName: "Mumbai Mavericks",
      maxOvers: 5,
      target: null,
      inningsBalls: CYCLE_BALLS.filter((b) => b.innings === 1),
      store: summaryStore,
      gemini: badSummaryGemini,
      publishEvent: () => {},
    });
    expect(result.headline).toContain("34/2");
    expect(result.headline).not.toContain("142/6");
  });
});
