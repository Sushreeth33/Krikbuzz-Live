import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { env } from "../env.js";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
});

/**
 * Shared Drizzle ORM instance backed by the pooled PostgreSQL connection.
 * Schema tables will be attached in subsequent milestones.
 * NOTE: Never acquire session advisory locks on this pool — use `advisoryLock.ts`.
 */
export const db = drizzle(pool);

export async function closeDbPool(): Promise<void> {
  await pool.end();
}
