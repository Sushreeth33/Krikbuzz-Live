import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { env } from "../env.js";
import * as schema from "./schema.js";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
});

/**
 * Shared Drizzle ORM instance backed by the pooled PostgreSQL connection.
 * NOTE: Never acquire session advisory locks on this pool — use `advisoryLock.ts`.
 */
export const db = drizzle(pool, { schema });

export type AppDatabase = typeof db;

export async function closeDbPool(): Promise<void> {
  await pool.end();
}
