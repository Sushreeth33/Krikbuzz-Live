import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { BallRecord, MatchRecord } from "@krikbuzz/shared";
import { createApp } from "../src/index.js";
import { createAuthMiddleware } from "../src/modules/auth/routes.js";
import { signAuthToken } from "../src/modules/auth/jwt.js";
import { answerMatchQuestion } from "../src/modules/ai/ask.js";
import type { GeminiClient } from "../src/modules/ai/gemini.js";
import { mapBallRow } from "../src/modules/engine/simulator.js";
import {
  applyMigrationsWithClient,
  type MigrationQueryClient,
} from "../src/db/migrate.js";
import {
  broadcastWicketPush,
  clearSentWicketPushKeys,
  type PushSender,
  type PushSubscriptionRecord,
  type PushSubscriptionStore,
} from "../src/modules/push/service.js";
import { createDemoRouter } from "../src/modules/demo/routes.js";
import { createDemoSimulatorLoop } from "../src/modules/engine/simulator.js";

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
  runsBat: 6,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "Rohit Verma",
  nonStriker: "Ishaan Nair",
  bowler: "Bhuvneshwar Das",
  commentary: "Six!",
  commentarySource: "template",
  createdAt: new Date().toISOString(),
  ...overrides,
});

const NO_GEMINI: GeminiClient = {
  isConfigured: false,
  modelChain: [],
  generateJson: vi.fn(),
};

describe("Batch 6: Push Batching, HI/TE Ask AI, Translations, Auto-Migrate & Live Role Check", () => {
  it("dispatches two wickets 2.5s apart, deduplicates matchId:seq, and isolates failures via Promise.allSettled", async () => {
    clearSentWicketPushKeys();
    const subs: PushSubscriptionRecord[] = [
      {
        id: "s1",
        userId: "u1",
        matchId: "demo",
        endpoint: "https://fcm.googleapis.com/fcm/send/1",
        p256dh: "p1",
        auth: "a1",
        lastSentAt: null,
      },
      {
        id: "s2",
        userId: "u2",
        matchId: "demo",
        endpoint: "https://fcm.googleapis.com/fcm/send/fail",
        p256dh: "p2",
        auth: "a2",
        lastSentAt: null,
      },
      {
        id: "s3",
        userId: "u3",
        matchId: "demo",
        endpoint: "https://fcm.googleapis.com/fcm/send/3",
        p256dh: "p3",
        auth: "a3",
        lastSentAt: null,
      },
    ];
    const store: PushSubscriptionStore = {
      upsert: async () => subs[0]!,
      deleteByEndpoint: async () => true,
      listByMatch: async () => subs,
      markSent: async () => {},
    };
    const sender: PushSender = {
      enabled: true,
      publicKey: "pub",
      send: vi.fn(async (sub) => {
        if (sub.endpoint.endsWith("/fail")) {
          throw new Error("temporary network blip");
        }
      }),
    };

    const t0 = new Date("2026-12-27T10:00:00Z");
    const r1 = await broadcastWicketPush({
      ball: makeBall({ seq: 10, isWicket: true, wicketType: "bowled" }),
      scoreLabel: "10/1 (0.4)",
      sender,
      store,
      now: t0,
      batchSize: 2,
    });
    expect(r1.sent).toBe(2); // s1 and s3 succeed even though s2 threw!

    // Exact same matchId:seq -> deduplicated
    const dup = await broadcastWicketPush({
      ball: makeBall({ seq: 10, isWicket: true, wicketType: "bowled" }),
      scoreLabel: "10/1 (0.4)",
      sender,
      store,
      now: new Date(t0.getTime() + 1_000),
    });
    expect(dup.sent).toBe(0);
    expect(dup.throttled).toBe(1);

    // Next wicket 2.5s later -> dispatched immediately!
    const r2 = await broadcastWicketPush({
      ball: makeBall({ seq: 11, isWicket: true, wicketType: "caught" }),
      scoreLabel: "10/2 (0.5)",
      sender,
      store,
      now: new Date(t0.getTime() + 2_500),
    });
    expect(r2.sent).toBe(2);
  });

  it("routes Hindi (Devanagari & Hinglish) and Telugu (script & romanized) queries deterministically without Gemini", async () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, runsBat: 6 }),
      makeBall({ seq: 2, ballInOver: 2, runsBat: 4 }),
    ];

    const hiDevanagari = await answerMatchQuestion({
      question: "कितने छक्के लगे?",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(hiDevanagari.intent).toBe("sixes_count");
    expect(hiDevanagari.language).toBe("hi");
    expect(hiDevanagari.answer).toContain("छक्के");

    const hiHinglish = await answerMatchQuestion({
      question: "score kya hai?",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(hiHinglish.intent).toBe("score");
    expect(hiHinglish.language).toBe("hi");
    expect(hiHinglish.answer).toContain("10/0");

    const teScript = await answerMatchQuestion({
      question: "స్కోర్ ఎంత?",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(teScript.intent).toBe("score");
    expect(teScript.language).toBe("te");
    expect(teScript.answer).toContain("10/0");

    const teRoman = await answerMatchQuestion({
      question: "enni sikslu kottaru?",
      match: MATCH,
      inningsBalls: balls,
      cycleBalls: balls,
      gemini: NO_GEMINI,
    });
    expect(teRoman.intent).toBe("sixes_count");
    expect(teRoman.language).toBe("te");
    expect(teRoman.answer).toContain("సిక్సర్లు");
  });

  it("round-trips persisted AI commentaryTranslations { hi, te } through mapBallRow", () => {
    const mapped = mapBallRow({
      id: 1,
      matchId: "demo",
      cycle: 1,
      seq: 5,
      innings: 1,
      overNumber: 1,
      ballInOver: 5,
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
      commentary: "Brilliant cover drive for four!",
      commentarySource: "ai",
      translations: {
        hi: "शानदार कवर ड्राइव पर चौका!",
        te: "అద్భుతమైన కవర్ డ్రైవ్‌తో ఫోర్!",
      },
      createdAt: new Date("2026-12-27T00:00:00Z"),
    });

    expect(mapped.commentaryTranslations).toEqual({
      hi: "शानदार कवर ड्राइव पर चौका!",
      te: "అద్భుతమైన కవర్ డ్రైవ్‌తో ఫోర్!",
    });
  });

  it("applies SQL migrations in sorted order exactly once (idempotent)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-mig-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "0002_second.sql"), "SELECT 2;");
      fs.writeFileSync(path.join(tmpDir, "0001_first.sql"), "SELECT 1;\n--> statement-breakpoint\nSELECT 11;");

      const executed: string[] = [];
      const appliedSet = new Set<string>();
      const fakeClient: MigrationQueryClient = {
        async query(sql, params) {
          executed.push(sql.trim());
          if (sql.includes("SELECT \"filename\" FROM \"schema_migrations\"")) {
            return { rows: Array.from(appliedSet).map((f) => ({ filename: f })) };
          }
          if (sql.includes("INSERT INTO \"schema_migrations\"") && params?.[0]) {
            appliedSet.add(String(params[0]));
          }
          return { rows: [] };
        },
      };

      const run1 = await applyMigrationsWithClient(fakeClient, tmpDir);
      expect(run1).toEqual({
        applied: ["0001_first.sql", "0002_second.sql"],
        skipped: [],
      });
      expect(executed.indexOf("SELECT 1;")).toBeLessThan(
        executed.indexOf("SELECT 2;"),
      );

      // Second run skips both cleanly
      const run2 = await applyMigrationsWithClient(fakeClient, tmpDir);
      expect(run2).toEqual({
        applied: [],
        skipped: ["0001_first.sql", "0002_second.sql"],
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects a demoted admin token with 403 via live DB role lookup", async () => {
    const secret = "batch6-live-role-check-secret-123456";
    // Token still claims role="admin", but live DB now returns role="fan"!
    const staleAdminToken = signAuthToken(
      { id: "u-demoted", email: "ex@example.com", name: "ExAdmin", role: "admin" },
      secret,
      "24h",
    );

    const auth = createAuthMiddleware(secret, {
      resolveUser: async (id) =>
        id === "u-demoted" ? { id, role: "fan" } : null,
    });
    const loop = createDemoSimulatorLoop({
      lock: { isLeader: () => true, start: async () => {}, stop: async () => {} },
      bowl: async () => {},
      tickMs: 60_000,
    });
    const app = createApp({ demoRouter: createDemoRouter(loop, auth) });

    const res = await request(app)
      .post("/api/demo/pause")
      .set("Authorization", `Bearer ${staleAdminToken}`);
    expect(res.status).toBe(403);
    loop.stop();
  });
});
