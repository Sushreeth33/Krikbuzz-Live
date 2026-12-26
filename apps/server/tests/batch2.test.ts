import { describe, expect, it, vi } from "vitest";
import {
  simulateBallOverrideSchema,
  type BallRecord,
  type MatchRecord,
} from "@krikbuzz/shared";
import {
  answerMatchQuestion,
  type AskIntentCache,
} from "../src/modules/ai/ask.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";
import {
  moderateChatMessage,
  runTier1Moderation,
} from "../src/modules/chat/moderation.js";
import {
  PredictionConflictError,
  resolvePredictionCycle,
  settleOverPredictionsInTx,
} from "../src/modules/predictions/service.js";
import {
  broadcastWicketPush,
  clearSentWicketPushKeys,
  type PushSender,
  type PushSubscriptionRecord,
  type PushSubscriptionStore,
} from "../src/modules/push/service.js";
import { buildTemplateCommentary } from "../src/modules/engine/scripts.js";

const MATCH: MatchRecord = {
  id: "demo",
  teamA: "Mumbai Mavericks",
  teamB: "Bengaluru Strikers",
  status: "live",
  cycle: 1,
  currentInnings: 2,
  currentOver: 2,
  currentLegalBall: 1,
  latestSeq: 6,
  maxOvers: 5,
  target: 25,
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
  nonStriker: "Shubman Kapoor",
  bowler: "Jasprit Desai",
  commentary: "Ball bowled",
  commentarySource: "template",
  createdAt: new Date().toISOString(),
  ...overrides,
});

describe("Batch 2: Ask AI, Predictions, Moderation, Override Validation & Push", () => {
  it("resolves per-player 6s/4s and scans both innings for top_scorer while caching Gemini intents", async () => {
    const cycleBalls: BallRecord[] = [
      // Innings 1: Rohit Verma scores 18 (2 sixes, 1 four)
      makeBall({ seq: 1, innings: 1, striker: "Rohit Verma", runsBat: 6 }),
      makeBall({ seq: 2, innings: 1, striker: "Rohit Verma", runsBat: 6 }),
      makeBall({ seq: 3, innings: 1, striker: "Rohit Verma", runsBat: 4 }),
      makeBall({ seq: 4, innings: 1, striker: "Rohit Verma", runsBat: 2 }),
      // Innings 2: Virat Nair scores 6 (1 six)
      makeBall({ seq: 5, innings: 2, striker: "Virat Nair", runsBat: 6 }),
      makeBall({ seq: 6, innings: 2, striker: "Virat Nair", runsBat: 0 }),
    ];
    const innings2Balls = cycleBalls.filter((b) => b.innings === 2);

    const cacheMap = new Map<string, { intent: string; player?: string; over?: number }>();
    const intentCache: AskIntentCache = {
      async get(h) {
        return (cacheMap.get(h) as { intent: "top_scorer" } | undefined) ?? null;
      },
      async set(h, val) {
        cacheMap.set(h, val);
      },
    };

    const gemini: GeminiClient = {
      isConfigured: false,
      modelChain: [],
      generateJson: vi.fn(),
    };

    // Per-player sixes (must return Rohit's 2, NOT innings 2 team total of 1)
    const sixes = await answerMatchQuestion({
      question: "How many sixes did Rohit Verma hit?",
      match: MATCH,
      inningsBalls: innings2Balls,
      cycleBalls,
      gemini,
      intentCache,
    });
    expect(sixes.intent).toBe("sixes_count");
    expect(sixes.answer).toContain("Rohit Verma");
    expect(sixes.answer).toContain("2 sixes");

    // Per-player fours
    const fours = await answerMatchQuestion({
      question: "How many fours did Rohit Verma hit?",
      match: MATCH,
      inningsBalls: innings2Balls,
      cycleBalls,
      gemini,
      intentCache,
    });
    expect(fours.intent).toBe("fours_count");
    expect(fours.answer).toContain("1 four");

    // Top scorer scans BOTH innings (Rohit Verma 18 > Virat Nair 6)
    const top = await answerMatchQuestion({
      question: "Who is the top scorer?",
      match: MATCH,
      inningsBalls: innings2Balls,
      cycleBalls,
      gemini,
      intentCache,
    });
    expect(top.intent).toBe("top_scorer");
    expect(top.answer).toContain("Rohit Verma");
    expect(top.answer).toContain("18 runs");
  });

  it("enforces strict next-open-over predictions and uses a single set-based SQL UPDATE for settlement", async () => {
    const matchState = {
      id: "demo",
      cycle: 1,
      currentInnings: 1 as const,
      currentOver: 2,
      currentLegalBall: 1,
      maxOvers: 5,
      openCycle: 1,
      openInnings: 1 as const,
      openOver: 3,
    };

    // Accepts exact next open over
    expect(resolvePredictionCycle(matchState, 1, 3)).toBe(1);

    // Rejects distant future over (over 5 while over 2 is in progress)
    expect(() => resolvePredictionCycle(matchState, 1, 5)).toThrow(
      PredictionConflictError,
    );
    // Rejects cross-innings future over
    expect(() => resolvePredictionCycle(matchState, 2, 1)).toThrow(
      PredictionConflictError,
    );

    // Verify set-based settlement invokes `tx.update` ONCE for all scored rows (no N+1 loop)
    const updateCalls: unknown[] = [];
    const fakeTx = {
      update: vi.fn(() => ({
        set: vi.fn((vals: unknown) => {
          updateCalls.push(vals);
          return {
            where: vi.fn(() => ({
              returning: vi.fn(async () => [{ id: "p1" }, { id: "p2" }, { id: "p3" }]),
            })),
          };
        }),
      })),
    };

    const res = await settleOverPredictionsInTx(
      fakeTx as unknown as Parameters<typeof settleOverPredictionsInTx>[0],
      {
        matchId: "demo",
        cycle: 1,
        innings: 1,
        overNumber: 2,
        actualRuns: 8,
        inningsEnded: false,
        partial: false,
      },
    );
    expect(res.scoredCount).toBe(3);
    expect(fakeTx.update).toHaveBeenCalledTimes(1);
    expect(updateCalls).toHaveLength(1);
  });

  it("blocks spaced, leetspeak, and Devanagari abuse while allowing benign casual phrases and isolating timeout cooldown", async () => {
    expect(runTier1Moderation("chu tiya").allowed).toBe(false);
    expect(runTier1Moderation("f u c k you").allowed).toBe(false);
    expect(runTier1Moderation("m@darchod").allowed).toBe(false);
    expect(runTier1Moderation("चूतिया").allowed).toBe(false);
    expect(runTier1Moderation("मादरचोद").allowed).toBe(false);
    // Benign English/sports phrase with "bc" shorthand must NOT false-positive
    expect(runTier1Moderation("what a knock, bc this is mad").allowed).toBe(true);

    // Ensure moderation passes skipCooldownOnTimeout: true
    const generateJson = vi.fn(async () => ({
      ok: false,
      text: null,
      safetyBlocked: false,
      reason: "timeout",
    }));
    const gemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite"],
      generateJson,
    };
    const mod = await moderateChatMessage("what a knock, bc this is mad", gemini);
    expect(mod.allowed).toBe(true);
    expect(generateJson).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutMs: 1_500,
        skipCooldownOnTimeout: true,
      }),
    );
  });

  it("rejects invalid extra + dismissal/bat-run combinations and removes free hit promise from no-ball template", () => {
    expect(
      simulateBallOverrideSchema.safeParse({
        extraType: "wide",
        runsBat: 4,
      }).success,
    ).toBe(false);
    expect(
      simulateBallOverrideSchema.safeParse({
        extraType: "wide",
        isWicket: true,
        wicketType: "bowled",
      }).success,
    ).toBe(false);
    expect(
      simulateBallOverrideSchema.safeParse({
        extraType: "noball",
        isWicket: true,
        wicketType: "caught",
      }).success,
    ).toBe(false);
    expect(
      simulateBallOverrideSchema.safeParse({
        extraType: "bye",
        runsBat: 2,
      }).success,
    ).toBe(false);

    // Valid combos remain accepted
    expect(
      simulateBallOverrideSchema.safeParse({
        extraType: "wide",
        runsBat: 0,
        extras: 1,
        isWicket: true,
        wicketType: "stumped",
      }).success,
    ).toBe(true);
    expect(
      simulateBallOverrideSchema.safeParse({
        extraType: "noball",
        runsBat: 4,
        extras: 1,
      }).success,
    ).toBe(true);

    const nbCommentary = buildTemplateCommentary({
      bowler: "Bumrah",
      striker: "Rohit",
      runsBat: 0,
      extras: 1,
      extraType: "noball",
      isWicket: false,
      wicketType: null,
      playerOut: null,
    });
    expect(nbCommentary.toLowerCase()).not.toContain("free hit");
  });

  it("sends push alerts for multiple wickets in a 5-over demo while deduplicating identical matchId:seq", async () => {
    clearSentWicketPushKeys();
    const sentPayloads: string[] = [];
    const sub: PushSubscriptionRecord = {
      id: "sub-1",
      userId: "u-1",
      matchId: "demo",
      endpoint: "https://push.example/sub-1",
      p256dh: "p256dh",
      auth: "auth",
      lastSentAt: null,
    };
    const store: PushSubscriptionStore = {
      upsert: async () => sub,
      deleteByEndpoint: async () => true,
      listByMatch: async () => [sub],
      markSent: async (_id, sentAt) => {
        sub.lastSentAt = sentAt;
      },
    };
    const sender: PushSender = {
      enabled: true,
      publicKey: "pub",
      send: async (_s, payload) => {
        sentPayloads.push(payload);
      },
    };

    const t0 = new Date("2026-12-27T00:00:00Z");
    const w1 = makeBall({ seq: 10, isWicket: true, wicketType: "bowled" });
    const r1 = await broadcastWicketPush({
      ball: w1,
      scoreLabel: "10/1 (1.0)",
      sender,
      store,
      now: t0,
    });
    expect(r1.sent).toBe(1);

    // Same seq=10 again -> deduplicated
    const dup = await broadcastWicketPush({
      ball: w1,
      scoreLabel: "10/1 (1.0)",
      sender,
      store,
      now: new Date(t0.getTime() + 10_000),
    });
    expect(dup.sent).toBe(0);
    expect(dup.throttled).toBe(1);

    // Second wicket 10s later (would have been suppressed by old 2-minute throttle) -> SENT!
    const w2 = makeBall({ seq: 14, isWicket: true, wicketType: "caught" });
    const r2 = await broadcastWicketPush({
      ball: w2,
      scoreLabel: "18/2 (1.4)",
      sender,
      store,
      now: new Date(t0.getTime() + 10_000),
    });
    expect(r2.sent).toBe(1);
    expect(sentPayloads).toHaveLength(2);
  });
});
