import { describe, expect, it, vi } from "vitest";
import type { BallRecord, MatchRecord } from "@krikbuzz/shared";
import {
  InvalidSimulationInputError,
  createSimulatorService,
} from "../src/modules/engine/simulator.js";
import { answerMatchQuestion } from "../src/modules/ai/ask.js";
import {
  computeBallInputHash,
  upgradeBallCommentary,
  type CommentaryStore,
} from "../src/modules/ai/commentary.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";
import type { AppDatabase } from "../src/db/index.js";

const MATCH: MatchRecord = {
  id: "demo",
  teamA: "Mumbai Mavericks",
  teamB: "Bengaluru Strikers",
  status: "live",
  cycle: 1,
  currentInnings: 1,
  currentOver: 1,
  currentLegalBall: 2,
  latestSeq: 2,
  maxOvers: 5,
  target: null,
  openCycle: 1,
  openInnings: 1,
  openOver: 2,
};

const makeBall = (overrides: Partial<BallRecord>): BallRecord => ({
  matchId: "demo",
  cycle: 1,
  seq: 1,
  innings: 1,
  overNumber: 1,
  ballInOver: 1,
  isLegal: true,
  runsBat: 4,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "Rohit Verma",
  nonStriker: "Ishaan Nair",
  bowler: "Bhuvneshwar Das",
  commentary: "Four!",
  commentarySource: "template",
  createdAt: new Date().toISOString(),
  ...overrides,
});

const NO_GEMINI: GeminiClient = {
  isConfigured: false,
  modelChain: [],
  generateJson: vi.fn(),
};

function makeFakeSimDb(priorBalls: Array<Record<string, unknown>>) {
  let seqCounter = priorBalls.length;
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: async () => [
            {
              id: "sandbox",
              teamA: "Chennai Chargers",
              teamB: "Delhi Dynamos",
              status: "live",
              cycle: 1,
              currentInnings: 1,
              currentOver: 1,
              currentLegalBall: 0,
              latestSeq: seqCounter,
              maxOvers: 5,
              target: null,
              openCycle: 1,
              openInnings: 1,
              openOver: 1,
            },
          ],
          orderBy: async () => priorBalls,
        }),
      }),
    }),
    insert: () => ({
      values: (vals: Record<string, unknown>) => ({
        returning: async () => {
          seqCounter += 1;
          return [
            {
              id: seqCounter,
              ...vals,
              translations: null,
              createdAt: new Date(),
            },
          ];
        },
      }),
    }),
    update: () => ({
      set: () => ({
        where: async () => [],
      }),
    }),
  };
  return {
    transaction: async <T,>(cb: (t: typeof tx) => Promise<T>) => cb(tx),
  } as unknown as AppDatabase;
}

describe("Final polish pass guards", () => {
  it("rejects overridden playerOut not in the batting roster / crease with 400 error", async () => {
    const { bowlNextDelivery } = createSimulatorService(makeFakeSimDb([]));

    await expect(
      bowlNextDelivery("sandbox", {
        isWicket: true,
        wicketType: "run_out",
        playerOut: "Ghost Batter",
      }),
    ).rejects.toThrow(InvalidSimulationInputError);

    // On-roster teammate not currently at the crease is also rejected.
    await expect(
      bowlNextDelivery("sandbox", {
        isWicket: true,
        wicketType: "run_out",
        playerOut: "Surya Iyer",
      }),
    ).rejects.toThrow(InvalidSimulationInputError);
  });

  it("enforces strict free-hit allowlist (rejects 'c and b', allows 'run_out')", async () => {
    const noBallRow = {
      id: 1,
      matchId: "sandbox",
      cycle: 1,
      seq: 1,
      innings: 1,
      overNumber: 1,
      ballInOver: 0,
      isLegal: false,
      runsBat: 0,
      extras: 1,
      extraType: "noball",
      isWicket: false,
      wicketType: null,
      playerOut: null,
      striker: "Rohit Verma",
      nonStriker: "Ishaan Nair",
      bowler: "Bhuvneshwar Das",
      commentary: "No-ball!",
      commentarySource: "template",
      translations: null,
      createdAt: new Date(),
    };

    const { bowlNextDelivery } = createSimulatorService(makeFakeSimDb([noBallRow]));

    await expect(
      bowlNextDelivery("sandbox", {
        runsBat: 0,
        extraType: null,
        isWicket: true,
        wicketType: "c and b",
      }),
    ).rejects.toThrow(InvalidSimulationInputError);

    await expect(
      bowlNextDelivery("sandbox", {
        runsBat: 0,
        extraType: null,
        isWicket: true,
        wicketType: "caught & bowled",
      }),
    ).rejects.toThrow(InvalidSimulationInputError);

    const allowed = await bowlNextDelivery("sandbox", {
      runsBat: 0,
      extraType: null,
      isWicket: true,
      wicketType: "run_out",
    });
    expect(allowed.ball.isWicket).toBe(true);
    expect(allowed.ball.wicketType).toBe("run_out");
  });

  it("guards bare-name unknown players like 'Kohli score' without breaking team/score queries", async () => {
    const balls = [
      makeBall({ seq: 1, runsBat: 6, striker: "Rohit Verma" }),
      makeBall({ seq: 2, ballInOver: 2, runsBat: 4, striker: "Rohit Verma" }),
    ];

    const kohli = await answerMatchQuestion({
      question: "Kohli score",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(kohli.intent).toBe("unknown");
    expect(kohli.answer).toBe("Kohli is not in this match's lineup.");

    const mumbai = await answerMatchQuestion({
      question: "Mumbai score",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(mumbai.intent).toBe("score");
    expect(mumbai.answer).toContain("Mumbai Mavericks");
    expect(mumbai.answer).toContain("10/0");

    const team = await answerMatchQuestion({
      question: "what is the score",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(team.intent).toBe("score");
    expect(team.answer).toContain("10/0");
  });

  it("preserves hi/te translations in commentary_cache across repeated deliveries", async () => {
    const ball = makeBall({ seq: 10, runsBat: 4 });
    const cache = new Map<string, string>();
    const savedUpdates: Array<{
      commentary: string;
      translations?: { hi?: string; te?: string };
    }> = [];
    const published: Array<Record<string, unknown>> = [];

    const store: CommentaryStore = {
      async getCachedLine(hash) {
        return cache.get(hash) ?? null;
      },
      async saveCachedLine(hash, line) {
        cache.set(hash, line);
      },
      async updateBallCommentary(_m, _seq, commentary, _src, translations) {
        savedUpdates.push({ commentary, translations });
      },
    };

    const gemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite"],
      generateJson: vi.fn(async () => ({
        ok: true,
        safetyBlocked: false,
        text: JSON.stringify({
          en: "Crisp drive through cover for four!",
          hi: "कवर से शानदार ड्राइव पर चौका!",
          te: "కవర్ మీదుగా అద్భుత డ్రైవ్‌తో ఫోర్!",
        }),
      })),
    };

    const first = await upgradeBallCommentary(ball, {
      store,
      gemini,
      publishEvent: (_m, evt) => {
        published.push(evt as unknown as Record<string, unknown>);
      },
    });
    expect(first).toEqual({ updated: true, source: "ai" });
    expect(cache.has(computeBallInputHash(ball))).toBe(true);

    // Second identical delivery hits cache and retains hi/te translations.
    const repeatBall = makeBall({ seq: 210, runsBat: 4 });
    const second = await upgradeBallCommentary(repeatBall, {
      store,
      gemini,
      publishEvent: (_m, evt) => {
        published.push(evt as unknown as Record<string, unknown>);
      },
    });
    expect(second).toEqual({ updated: true, source: "cache" });
    expect(gemini.generateJson).toHaveBeenCalledTimes(1);
    expect(savedUpdates[1]?.translations).toEqual({
      hi: "कवर से शानदार ड्राइव पर चौका!",
      te: "కవర్ మీదుగా అద్భుత డ్రైవ్‌తో ఫోర్!",
    });
    expect(published[1]?.commentaryTranslations).toEqual({
      hi: "कवर से शानदार ड्राइव पर चौका!",
      te: "కవర్ మీదుగా అద్భుత డ్రైవ్‌తో ఫోర్!",
    });
  });
});
