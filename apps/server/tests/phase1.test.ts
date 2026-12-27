import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { BallRecord } from "@krikbuzz/shared";
import { parseEnv } from "../src/env.js";
import {
  applyMigrationsWithClient,
  runStartupMigrations,
  type MigrationQueryClient,
} from "../src/db/migrate.js";
import { WS_MAX_REPLAY_GAP, WsHub } from "../src/ws/hub.js";

const makeBall = (seq: number): BallRecord => ({
  matchId: "demo",
  cycle: 1,
  seq,
  innings: 1,
  overNumber: Math.floor((seq - 1) / 6) + 1,
  ballInOver: ((seq - 1) % 6) + 1,
  isLegal: true,
  runsBat: 1,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "Rohit Verma",
  nonStriker: "Ishaan Nair",
  bowler: "Bhuvneshwar Das",
  commentary: `Ball ${seq}`,
  commentarySource: "template",
  createdAt: new Date().toISOString(),
});

describe("Phase 1 release blockers", () => {
  it("keeps receiving live balls after match_reset when replay gap exceeds WS_MAX_REPLAY_GAP", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const total = WS_MAX_REPLAY_GAP + 50;
    const ringTail = Array.from({ length: 10 }, (_, i) =>
      makeBall(total - 9 + i),
    );

    const hub = new WsHub({
      instanceId: "app-1",
      ringSize: 10,
      historyStore: {
        matchExists: async () => true,
        listMatchIds: async () => ["demo"],
        getLatestSeq: async () => total,
        getLatestBalls: async () => ringTail,
        getBallsRange: async () => [],
        getBallsPage: async () => [],
      },
    });
    await hub.warmUp(["demo"]);

    const fakeWs = {
      readyState: 1,
      bufferedAmount: 0,
      on: vi.fn(),
      close: vi.fn(),
      terminate: vi.fn(),
      send: vi.fn((payload: string, cb?: (err?: Error) => void) => {
        sent.push(JSON.parse(payload) as Record<string, unknown>);
        cb?.();
      }),
    };

    await hub.handleConnection(
      fakeWs as unknown as import("ws").WebSocket,
      "demo",
      0,
    );

    expect(sent.map((f) => f.type)).toEqual(["hello", "match_reset"]);
    expect(hub.getClientCount("demo")).toBe(1);

    // Subsequent live balls must still be delivered to this socket.
    const nextBall = makeBall(total + 1);
    await hub.handlePubSubEvent("demo", {
      type: "ball",
      seq: nextBall.seq,
      ball: nextBall,
    });

    expect(sent.map((f) => f.type)).toEqual(["hello", "match_reset", "ball"]);
    expect(sent[2]?.seq).toBe(total + 1);
    hub.close();
  });

  it("does not add a socket that closed during match_reset send", async () => {
    const total = WS_MAX_REPLAY_GAP + 10;
    const ringTail = Array.from({ length: 5 }, (_, i) =>
      makeBall(total - 4 + i),
    );
    const hub = new WsHub({
      instanceId: "app-1",
      ringSize: 5,
      historyStore: {
        matchExists: async () => true,
        listMatchIds: async () => ["demo"],
        getLatestSeq: async () => total,
        getLatestBalls: async () => ringTail,
        getBallsRange: async () => [],
        getBallsPage: async () => [],
      },
    });
    await hub.warmUp(["demo"]);

    let sendCount = 0;
    const fakeWs = {
      readyState: 1,
      bufferedAmount: 0,
      on: vi.fn(),
      close: vi.fn(),
      terminate: vi.fn(),
      send: vi.fn((_payload: string, cb?: (err?: Error) => void) => {
        sendCount += 1;
        if (sendCount === 2) {
          // Simulate socket closing right as match_reset completes
          fakeWs.readyState = 3;
        }
        cb?.();
      }),
    };

    await hub.handleConnection(
      fakeWs as unknown as import("ws").WebSocket,
      "demo",
      0,
    );

    expect(hub.getClientCount("demo")).toBe(0);
    hub.close();
  });

  it("strips empty strings for optional env vars from docker-compose", () => {
    const parsed = parseEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      JWT_SECRET: "super-strong-prod-secret-value-987654",
      GEMINI_API_KEY: "",
      GEMINI_MODEL_FALLBACKS: "",
      VAPID_PUBLIC_KEY: "",
      VAPID_PRIVATE_KEY: "",
      VAPID_SUBJECT: "",
      ADMIN_EMAIL: "",
      ADMIN_PASSWORD: "",
      ADMIN_NAME: "",
    });

    expect(parsed.GEMINI_API_KEY).toBeUndefined();
    expect(parsed.GEMINI_MODEL_FALLBACKS).toBeUndefined();
    expect(parsed.VAPID_PUBLIC_KEY).toBeUndefined();
    expect(parsed.VAPID_PRIVATE_KEY).toBeUndefined();
    expect(parsed.VAPID_SUBJECT).toBe("mailto:admin@krikbuzz.local");
    expect(parsed.ADMIN_EMAIL).toBeUndefined();
    expect(parsed.ADMIN_PASSWORD).toBeUndefined();
    expect(parsed.ADMIN_NAME).toBe("Krikbuzz Admin");
  });

  it("baselines 0000 when schema_migrations is empty and public.balls already exists, and throws on missing dir", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-mig-baseline-"));
    try {
      fs.writeFileSync(
        path.join(tmpDir, "0000_young_metal_master.sql"),
        'CREATE TABLE "balls" (id int);',
      );
      fs.writeFileSync(
        path.join(tmpDir, "0001_prediction_indexes.sql"),
        'CREATE INDEX IF NOT EXISTS "idx_1" ON "balls" (id);',
      );
      fs.writeFileSync(
        path.join(tmpDir, "0002_ball_translations.sql"),
        'ALTER TABLE "balls" ADD COLUMN IF NOT EXISTS "translations" jsonb;',
      );

      // Case 1: Fresh database (public.balls does not exist)
      const freshApplied = new Set<string>();
      const freshClient: MigrationQueryClient = {
        async query(sql, params) {
          if (sql.includes('SELECT "filename" FROM "schema_migrations"')) {
            return { rows: Array.from(freshApplied).map((f) => ({ filename: f })) };
          }
          if (sql.includes("to_regclass('public.balls')")) {
            return { rows: [{ balls_table: null }] };
          }
          if (sql.includes('INSERT INTO "schema_migrations"') && params?.[0]) {
            freshApplied.add(String(params[0]));
          }
          return { rows: [] };
        },
      };
      const freshRun = await applyMigrationsWithClient(freshClient, tmpDir);
      expect(freshRun.applied).toEqual([
        "0000_young_metal_master.sql",
        "0001_prediction_indexes.sql",
        "0002_ball_translations.sql",
      ]);

      // Case 2: Existing 0000-only database (public.balls exists, schema_migrations empty)
      const preApplied = new Set<string>();
      const preExecuted: string[] = [];
      const preClient: MigrationQueryClient = {
        async query(sql, params) {
          preExecuted.push(sql);
          if (sql.includes('SELECT "filename" FROM "schema_migrations"')) {
            return { rows: Array.from(preApplied).map((f) => ({ filename: f })) };
          }
          if (sql.includes("to_regclass('public.balls')")) {
            return { rows: [{ balls_table: "balls" }] };
          }
          if (sql.includes('INSERT INTO "schema_migrations"') && params?.[0]) {
            preApplied.add(String(params[0]));
          }
          return { rows: [] };
        },
      };
      const preRun = await applyMigrationsWithClient(preClient, tmpDir);
      expect(preRun.skipped).toEqual(["0000_young_metal_master.sql"]);
      expect(preRun.applied).toEqual([
        "0001_prediction_indexes.sql",
        "0002_ball_translations.sql",
      ]);
      expect(preApplied.has("0000_young_metal_master.sql")).toBe(true);
      expect(preExecuted.some((s) => s.includes('CREATE TABLE "balls"'))).toBe(false);

      // Re-run skips all three
      const secondRun = await applyMigrationsWithClient(preClient, tmpDir);
      expect(secondRun.applied).toEqual([]);
      expect(secondRun.skipped).toEqual([
        "0000_young_metal_master.sql",
        "0001_prediction_indexes.sql",
        "0002_ball_translations.sql",
      ]);

      // Missing migrations directory must throw
      await expect(
        runStartupMigrations({
          databaseUrl: "postgresql://unused:unused@127.0.0.1:1/unused",
          migrationsDir: path.join(tmpDir, "does-not-exist"),
        }),
      ).rejects.toThrow(/not found/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
