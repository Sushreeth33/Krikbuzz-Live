import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const MIGRATION_LOCK_KEY = 824_193_701;
const BASELINE_MIGRATION = "0000_young_metal_master.sql";

export interface MigrationQueryClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export function splitSqlStatements(sql: string): string[] {
  return sql
    .split(/-->\s*statement-breakpoint/gi)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Applies `*.sql` migration files in sorted filename order exactly once,
 * tracked via `schema_migrations`.
 * Each migration runs inside a single transaction.
 */
export async function applyMigrationsWithClient(
  client: MigrationQueryClient,
  migrationsDir: string,
): Promise<{ applied: string[]; skipped: string[] }> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS "schema_migrations" (
      "filename" text PRIMARY KEY,
      "applied_at" timestamp with time zone DEFAULT now() NOT NULL
    );`,
  );

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const appliedRows = await client.query(
    `SELECT "filename" FROM "schema_migrations";`,
  );
  const alreadyApplied = new Set(
    appliedRows.rows.map((r) => String(r.filename)),
  );

  // Baseline databases created before schema_migrations existed so 0001+ still run.
  if (alreadyApplied.size === 0 && files.includes(BASELINE_MIGRATION)) {
    const existing = await client.query(
      `SELECT to_regclass('public.balls') AS balls_table;`,
    );
    if (existing.rows[0]?.balls_table) {
      await client.query(
        `INSERT INTO "schema_migrations" ("filename") VALUES ($1) ON CONFLICT DO NOTHING;`,
        [BASELINE_MIGRATION],
      );
      alreadyApplied.add(BASELINE_MIGRATION);
    }
  }

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of files) {
    if (alreadyApplied.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const rawSql = fs.readFileSync(path.join(migrationsDir, filename), "utf8");
    const statements = splitSqlStatements(rawSql);

    await client.query("BEGIN");
    try {
      for (const stmt of statements) {
        await client.query(stmt);
      }
      await client.query(
        `INSERT INTO "schema_migrations" ("filename") VALUES ($1) ON CONFLICT DO NOTHING;`,
        [filename],
      );
      await client.query("COMMIT");
      applied.push(filename);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(
        `Migration "${filename}" failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return { applied, skipped };
}

/**
 * Default migrations directory resolved relative to this module
 * (`apps/server/src/db/migrate.ts` or `apps/server/dist/db/migrate.js`).
 */
export function resolveDefaultMigrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../drizzle");
}

/**
 * Advisory-locked startup migration runner.
 * Acquires a dedicated non-pooled `pg.Client` advisory lock so concurrent
 * `app-1` and `app-2` containers never race while applying migrations.
 */
export async function runStartupMigrations(options: {
  databaseUrl: string;
  migrationsDir?: string;
}): Promise<{ applied: string[]; skipped: string[] }> {
  const dir = options.migrationsDir ?? resolveDefaultMigrationsDir();
  if (!fs.existsSync(dir)) {
    throw new Error(`Migrations directory not found: ${dir}`);
  }

  const client = new pg.Client({
    connectionString: options.databaseUrl,
    connectionTimeoutMillis: 5_000,
  });

  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1);", [MIGRATION_LOCK_KEY]);
    try {
      return await applyMigrationsWithClient(
        {
          query: (sql, params) => client.query(sql, params),
        },
        dir,
      );
    } finally {
      await client
        .query("SELECT pg_advisory_unlock($1);", [MIGRATION_LOCK_KEY])
        .catch(() => {});
    }
  } finally {
    await client.end().catch(() => {});
  }
}
