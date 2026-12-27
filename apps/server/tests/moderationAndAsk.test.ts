import { describe, expect, it, vi } from "vitest";
import type { BallRecord, MatchRecord } from "@krikbuzz/shared";
import {
  moderateChatMessage,
  runTier1Moderation,
} from "../src/modules/chat/moderation.js";
import { answerMatchQuestion } from "../src/modules/ai/ask.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";

const NO_GEMINI: GeminiClient = {
  isConfigured: false,
  modelChain: [],
  generateJson: vi.fn(),
};

const MATCH: MatchRecord = {
  id: "demo",
  teamA: "Mumbai Mavericks",
  teamB: "Bengaluru Strikers",
  status: "live",
  cycle: 1,
  currentInnings: 2,
  currentOver: 2,
  currentLegalBall: 1,
  latestSeq: 13,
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

// Innings 1 (Mumbai Mavericks): 34/2 in 2.0 ov
//   Rohit Verma: 6, 6, 4, 4 = 20 runs (2x6, 2x4)
//   Ishaan Nair: 6, 0(W b Bhuvneshwar Das)
//   Virat Menon: 6, 2(W run_out)
// Innings 2 (Bengaluru Strikers): chasing 35
//   Over 1 (COMPLETED, 6 legal balls): 2 fours (KL Sharma seq 9=4, seq 11=4), 1 wicket (Shubman Kapoor b Jasprit Desai), total 13/1
//   Over 2 (CURRENT, 1 legal ball): 0 runs (seq 15) -> total 13/1 in 1.1 ov
// Bowling wicket leaders across cycle:
//   Bhuvneshwar Das: 1 wicket
//   Jasprit Desai: 2 wickets (seq 10 Shubman Kapoor + seq 14 Shreyas Patil)
const CYCLE_BALLS: BallRecord[] = [
  makeBall({ seq: 1, innings: 1, overNumber: 1, ballInOver: 1, striker: "Rohit Verma", runsBat: 6 }),
  makeBall({ seq: 2, innings: 1, overNumber: 1, ballInOver: 2, striker: "Rohit Verma", runsBat: 6 }),
  makeBall({ seq: 3, innings: 1, overNumber: 1, ballInOver: 3, striker: "Rohit Verma", runsBat: 4 }),
  makeBall({ seq: 4, innings: 1, overNumber: 1, ballInOver: 4, striker: "Rohit Verma", runsBat: 4 }),
  makeBall({ seq: 5, innings: 1, overNumber: 1, ballInOver: 5, striker: "Ishaan Nair", nonStriker: "Rohit Verma", runsBat: 6 }),
  makeBall({ seq: 6, innings: 1, overNumber: 1, ballInOver: 6, striker: "Ishaan Nair", nonStriker: "Rohit Verma", runsBat: 0, isWicket: true, wicketType: "bowled", playerOut: "Ishaan Nair", bowler: "Bhuvneshwar Das" }),
  makeBall({ seq: 7, innings: 1, overNumber: 2, ballInOver: 1, striker: "Virat Menon", nonStriker: "Rohit Verma", runsBat: 6 }),
  makeBall({ seq: 8, innings: 1, overNumber: 2, ballInOver: 2, striker: "Virat Menon", nonStriker: "Rohit Verma", runsBat: 2, isWicket: true, wicketType: "run_out", playerOut: "Virat Menon" }),
  // Innings 2, Over 1 (completed, 2 fours, 2 bowler wickets for Jasprit Desai)
  makeBall({ seq: 9, innings: 2, overNumber: 1, ballInOver: 1, striker: "KL Sharma", nonStriker: "Shubman Kapoor", bowler: "Jasprit Desai", runsBat: 4 }),
  makeBall({ seq: 10, innings: 2, overNumber: 1, ballInOver: 2, striker: "Shubman Kapoor", nonStriker: "KL Sharma", bowler: "Jasprit Desai", runsBat: 0, isWicket: true, wicketType: "bowled", playerOut: "Shubman Kapoor" }),
  makeBall({ seq: 11, innings: 2, overNumber: 1, ballInOver: 3, striker: "KL Sharma", nonStriker: "Shreyas Patil", bowler: "Jasprit Desai", runsBat: 4 }),
  makeBall({ seq: 12, innings: 2, overNumber: 1, ballInOver: 4, striker: "KL Sharma", nonStriker: "Shreyas Patil", bowler: "Jasprit Desai", runsBat: 1 }),
  makeBall({ seq: 13, innings: 2, overNumber: 1, ballInOver: 5, striker: "Shreyas Patil", nonStriker: "KL Sharma", bowler: "Jasprit Desai", runsBat: 2 }),
  makeBall({ seq: 14, innings: 2, overNumber: 1, ballInOver: 6, striker: "Shreyas Patil", nonStriker: "KL Sharma", bowler: "Jasprit Desai", runsBat: 0, isWicket: true, wicketType: "caught", playerOut: "Shreyas Patil" }),
  // Innings 2, Over 2 (current, 1 dot ball, 0 fours)
  makeBall({ seq: 15, innings: 2, overNumber: 2, ballInOver: 1, striker: "KL Sharma", nonStriker: "Rinku Bose", bowler: "Arshdeep Sethi", runsBat: 0 }),
];

const INN2_BALLS = CYCLE_BALLS.filter((b) => b.innings === 2);

describe("Chat moderation false-positive & threat-phrase hardening", () => {
  it("allows benign cricket phrases and proper nouns even without Gemini", async () => {
    const allowed = [
      "he will kill it today",
      "that catch was a bomb",
      "what a stab at the ball",
      "shot to kill the spin",
      "MC Stan concert after the match",
      "Niki Lauda was a legend",
      "what a grand innings",
    ];
    for (const msg of allowed) {
      expect(runTier1Moderation(msg).allowed, `tier1: ${msg}`).toBe(true);
      expect((await moderateChatMessage(msg, NO_GEMINI)).allowed, `full: ${msg}`).toBe(true);
    }
  });

  it("blocks abusive, obfuscated, and threatening phrases", async () => {
    const blocked = [
      "ch00tiya",
      "you are trash go and die",
      "mc",
      "lauda",
      "kill yourself",
      "i will kill you",
      "bomb threat",
    ];
    for (const msg of blocked) {
      expect(runTier1Moderation(msg).allowed, `tier1: ${msg}`).toBe(false);
      expect((await moderateChatMessage(msg, NO_GEMINI)).allowed, `full: ${msg}`).toBe(false);
    }
  });

  it("fails closed on threatening phrases when Gemini times out", async () => {
    const timeoutGemini: GeminiClient = {
      isConfigured: true,
      modelChain: ["gemini-3.5-flash-lite"],
      generateJson: vi.fn(async () => ({
        ok: false,
        text: null,
        safetyBlocked: false,
        reason: "timeout",
      })),
    };
    expect(
      (await moderateChatMessage("i want to stab the umpire", timeoutGemini)).allowed,
    ).toBe(false);
    expect(
      (await moderateChatMessage("he will kill it today", timeoutGemini)).allowed,
    ).toBe(true);
  });
});

describe("Ask AI chasing side, over semantics & HI/TE routing", () => {
  it("answers 'score of the chasing side' for the chasing team instead of treating 'chasing' as a player", async () => {
    const res = await answerMatchQuestion({
      question: "score of the chasing side",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(res.intent).toBe("score");
    expect(res.answer).toContain("Bengaluru Strikers");
    expect(res.answer).toContain("11/2");
    expect(res.answer).not.toMatch(/not in this match/i);
  });

  it("counts fours in the last completed over and reports when this over has no ball yet", async () => {
    const lastOverFours = await answerMatchQuestion({
      question: "fours in the last over",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(lastOverFours.intent).toBe("fours_count");
    expect(lastOverFours.answer).toContain("over 1");
    expect(lastOverFours.answer).toContain("2 fours");

    // Current over 2 just started (no ball bowled in over 2 yet)
    const inn2Over1Done = INN2_BALLS.filter((b) => b.overNumber === 1);
    const matchStartOfOver2: MatchRecord = {
      ...MATCH,
      currentOver: 2,
      currentLegalBall: 0,
    };
    const thisOverEmpty = await answerMatchQuestion({
      question: "fours in this over",
      match: matchStartOfOver2,
      inningsBalls: inn2Over1Done,
      cycleBalls: CYCLE_BALLS.filter((b) => b.seq <= 14),
      gemini: NO_GEMINI,
    });
    expect(thisOverEmpty.intent).toBe("fours_count");
    expect(thisOverEmpty.answer).toMatch(/no ball has been bowled yet/i);
    expect(thisOverEmpty.answer).toContain("over 2");
  });

  it("answers 'sabse zyada wicket kisne liye' with the leading wicket-taker", async () => {
    const res = await answerMatchQuestion({
      question: "sabse zyada wicket kisne liye",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(res.intent).toBe("best_bowler");
    expect(res.language).toBe("hi");
    expect(res.answer).toContain("जसप्रीत देसाई");
    expect(res.answer).toContain("2/");
  });

  it("answers 'kaun out hua' by listing dismissed batters", async () => {
    const res = await answerMatchQuestion({
      question: "kaun out hua",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(res.intent).toBe("who_got_out");
    expect(res.language).toBe("hi");
    expect(res.answer).toContain("शुभमन कपूर");
    expect(res.answer).toContain("श्रेयस पाटिल");
  });

  it("resolves named players in Hindi and Telugu and refuses unknown names like Kohli instead of returning a team total", async () => {
    // Known player in Hindi Devanagari (Rohit Verma: 2 sixes, 20 runs in innings 1)
    const hiRohit = await answerMatchQuestion({
      question: "रोहित वर्मा ने कितने छक्के मारे?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(hiRohit.intent).toBe("sixes_count");
    expect(hiRohit.language).toBe("hi");
    expect(hiRohit.answer).toContain("रोहित वर्मा");
    expect(hiRohit.answer).toContain("2 छक्के");

    // Known player in Telugu script (Rohit Verma: 2 fours)
    const teRohit = await answerMatchQuestion({
      question: "రోహిత్ వర్మ ఎన్ని ఫోర్లు కొట్టాడు?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(teRohit.intent).toBe("fours_count");
    expect(teRohit.language).toBe("te");
    expect(teRohit.answer).toContain("రోహిత్ వర్మ");
    expect(teRohit.answer).toContain("2 ఫోర్లు");

    // Known player in Hinglish
    const hiRohitLatin = await answerMatchQuestion({
      question: "Rohit ne kitne run banaye?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(hiRohitLatin.language).toBe("hi");
    expect(hiRohitLatin.answer).toContain("रोहित वर्मा");
    expect(hiRohitLatin.answer).toContain("20 रन");

    // Unknown player: Kohli in Hindi script (must NOT match Virat Menon or return team total)
    const hiKohli = await answerMatchQuestion({
      question: "विराट कोहली ने कितने रन बनाए?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(hiKohli.intent).toBe("unknown");
    expect(hiKohli.language).toBe("hi");
    expect(hiKohli.answer).not.toContain("विराट मेनन");
    expect(hiKohli.answer).not.toContain("11/2");

    // Unknown player: Kohli in Telugu script
    const teKohli = await answerMatchQuestion({
      question: "కోహ్లీ ఎన్ని సిక్సర్లు కొట్టాడు?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(teKohli.intent).toBe("unknown");
    expect(teKohli.language).toBe("te");
    expect(teKohli.answer).toContain("కోహ్లీ");

    // Unknown player: Virat Kohli in Telugu script (must NOT match Virat Menon)
    const teViratKohli = await answerMatchQuestion({
      question: "విరాట్ కోహ్లీ స్కోర్ ఎంత?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(teViratKohli.intent).toBe("unknown");
    expect(teViratKohli.language).toBe("te");
    expect(teViratKohli.answer).not.toContain("విరాట్ మీనన్");

    // Unresolvable arbitrary name in Hindi (must refuse rather than return team total)
    const hiUnknown = await answerMatchQuestion({
      question: "रामलाल ने कितने छक्के मारे?",
      match: MATCH,
      inningsBalls: INN2_BALLS,
      cycleBalls: CYCLE_BALLS,
      gemini: NO_GEMINI,
    });
    expect(hiUnknown.intent).toBe("unknown");
    expect(hiUnknown.language).toBe("hi");
  });
});
