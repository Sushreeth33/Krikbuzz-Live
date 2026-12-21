import pg from "pg";
import { LEADER_LOCK_ID, LEADER_RETRY_INTERVAL_MS } from "@krikbuzz/shared";
import { env } from "../env.js";

const { Client } = pg;

export interface AdvisoryLockHandle {
  isLeader: () => boolean;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

/**
 * Dedicated, non-pooled `pg.Client` placeholder for PostgreSQL session advisory-lock
 * leader election. Keeping the lock on its own client ensures that closing or pooling
 * queries in Drizzle never accidentally releases or leaks the session lock.
 *
 * Full leader loop / simulator orchestration is wired in a later milestone.
 */
export function createAdvisoryLock(
  connectionString: string = env.DATABASE_URL,
  lockId: number = LEADER_LOCK_ID,
  retryIntervalMs: number = LEADER_RETRY_INTERVAL_MS,
): AdvisoryLockHandle {
  let client: pg.Client | null = null;
  let timer: NodeJS.Timeout | null = null;
  let holdingLock = false;
  let stopped = false;

  const stepDown = () => {
    holdingLock = false;
  };

  const ensureClient = async (): Promise<pg.Client> => {
    if (client) {
      return client;
    }
    const nextClient = new Client({ connectionString });
    nextClient.on("error", () => {
      stepDown();
      client = null;
    });
    nextClient.on("end", () => {
      stepDown();
      client = null;
    });
    await nextClient.connect();
    client = nextClient;
    return nextClient;
  };

  const tryAcquire = async (): Promise<void> => {
    if (stopped || holdingLock) {
      return;
    }
    try {
      const activeClient = await ensureClient();
      const result = await activeClient.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS acquired",
        [lockId],
      );
      holdingLock = Boolean(result.rows[0]?.acquired);
    } catch {
      stepDown();
    }
  };

  return {
    isLeader: () => holdingLock,
    start: async () => {
      stopped = false;
      await tryAcquire();
      if (!timer) {
        timer = setInterval(() => {
          void tryAcquire();
        }, retryIntervalMs);
        timer.unref();
      }
    },
    stop: async () => {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      stepDown();
      if (client) {
        const activeClient = client;
        client = null;
        await activeClient.end().catch(() => {});
      }
    },
  };
}
