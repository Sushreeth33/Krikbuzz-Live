import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.js";
import { createSimulatorService } from "../src/modules/engine/simulator.js";
import { createPgPredictionStore } from "../src/modules/predictions/service.js";

const DATABASE_URL = process.env.DATABASE_URL;

async function canConnectPg(url: string | undefined): Promise<boolean> {
  if (!url) return false;
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 1500,
  });
  try {
    await client.connect();
    await client.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

describe("Real PostgreSQL Concurrency: FOR SHARE predictions vs FOR UPDATE ball writes", () => {
  it("executes concurrent predictions and deliveries with zero deadlocks or lost updates", async (ctx) => {
    const reachable = await canConnectPg(DATABASE_URL);
    if (!reachable || !DATABASE_URL) {
      ctx.skip();
      return;
    }

    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
    const db = drizzle(pool, { schema });
    const matchId = `conc-test-${crypto.randomUUID().slice(0, 8)}`;
    const userIds: string[] = [];

    try {
      await db.insert(schema.matches).values({
        id: matchId,
        teamA: "Mumbai Mavericks",
        teamB: "Bengaluru Strikers",
        status: "live",
        cycle: 1,
        currentInnings: 1,
        currentOver: 1,
        currentLegalBall: 0,
        latestSeq: 0,
        maxOvers: 5,
        target: null,
        openCycle: 1,
        openInnings: 1,
        openOver: 1,
      });

      for (let i = 0; i < 5; i += 1) {
        const [u] = await db
          .insert(schema.users)
          .values({
            email: `${matchId}-${i}@example.com`,
            passwordHash: "unused-test-hash",
            name: `Conc Fan ${i}`,
            role: "fan",
          })
          .returning({ id: schema.users.id });
        userIds.push(u!.id);
      }

      const predStore = createPgPredictionStore(db);
      const { bowlNextDelivery } = createSimulatorService(db);

      // Run 5 FOR SHARE predictions concurrently with 2 FOR UPDATE ball writes.
      const results = await Promise.allSettled([
        ...userIds.map((userId) =>
          predStore.createWithShareLock({
            matchId,
            userId,
            innings: 1,
            over: 1,
            bucket: "6-10",
          }),
        ),
        bowlNextDelivery(matchId, { runsBat: 1, extraType: null, isWicket: false }),
        bowlNextDelivery(matchId, { runsBat: 4, extraType: null, isWicket: false }),
      ]);

      const rejected = results.filter((r) => r.status === "rejected");
      // No deadlocks or DB errors; only legitimate window-closed 409 conflicts allowed.
      for (const r of rejected) {
        expect(String((r as PromiseRejectedResult).reason)).toMatch(
          /next open over|PredictionConflictError/i,
        );
      }

      const [matchAfter] = await db
        .select()
        .from(schema.matches)
        .where(eq(schema.matches.id, matchId));
      expect(matchAfter?.latestSeq).toBe(2);
    } finally {
      await db.delete(schema.matches).where(eq(schema.matches.id, matchId));
      for (const id of userIds) {
        await db.delete(schema.users).where(eq(schema.users.id, id));
      }
      await pool.end();
    }
  });
});
