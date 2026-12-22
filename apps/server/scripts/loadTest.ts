/**
 * 50-client WebSocket load & monotonicity verification script.
 *
 * Usage:
 *   WS_URL=ws://localhost/ws MATCH_ID=demo CLIENTS=50 DURATION_MS=15000 \
 *     npx tsx apps/server/scripts/loadTest.ts
 */
import WebSocket from "ws";

const WS_URL = process.env.WS_URL ?? "ws://localhost/ws";
const MATCH_ID = process.env.MATCH_ID ?? "demo";
const CLIENTS = Number(process.env.CLIENTS ?? 50);
const DURATION_MS = Number(process.env.DURATION_MS ?? 15_000);

interface ClientStats {
  id: number;
  lastSeq: number;
  received: number;
  duplicates: number;
  gaps: number;
  latenciesMs: number[];
  connected: boolean;
  errors: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return Math.round(sorted[idx]!);
}

async function run(): Promise<void> {
  const url = `${WS_URL}?matchId=${encodeURIComponent(MATCH_ID)}&since=0`;
  console.log(
    `[load-test] Connecting ${CLIENTS} clients to ${url} for ${DURATION_MS}ms...`,
  );

  const stats: ClientStats[] = [];
  const sockets: WebSocket[] = [];
  const seqFirstSeenAt = new Map<number, number>();

  for (let i = 0; i < CLIENTS; i += 1) {
    const clientStat: ClientStats = {
      id: i + 1,
      lastSeq: -1,
      received: 0,
      duplicates: 0,
      gaps: 0,
      latenciesMs: [],
      connected: false,
      errors: 0,
    };
    stats.push(clientStat);

    const ws = new WebSocket(url);
    sockets.push(ws);

    ws.on("open", () => {
      clientStat.connected = true;
    });

    ws.on("error", () => {
      clientStat.errors += 1;
    });

    ws.on("message", (raw) => {
      const now = Date.now();
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        clientStat.errors += 1;
        return;
      }

      if (frame.type === "hello") {
        return;
      }

      if (frame.type !== "ball") {
        if ("seq" in frame) {
          throw new Error(
            `Protocol violation: non-ball frame (${String(frame.type)}) carried top-level seq`,
          );
        }
        return;
      }

      const seq = Number(frame.seq);
      if (clientStat.lastSeq === -1) {
        clientStat.lastSeq = seq;
      } else if (seq <= clientStat.lastSeq) {
        clientStat.duplicates += 1;
        return;
      } else if (seq > clientStat.lastSeq + 1) {
        clientStat.gaps += seq - clientStat.lastSeq - 1;
        clientStat.lastSeq = seq;
      } else {
        clientStat.lastSeq = seq;
      }

      clientStat.received += 1;

      const ballObj = frame.ball as { createdAt?: string } | undefined;
      if (ballObj?.createdAt) {
        const createdMs = Date.parse(ballObj.createdAt);
        if (Number.isFinite(createdMs) && createdMs <= now) {
          clientStat.latenciesMs.push(now - createdMs);
        }
      } else {
        const firstSeen = seqFirstSeenAt.get(seq) ?? now;
        if (!seqFirstSeenAt.has(seq)) {
          seqFirstSeenAt.set(seq, firstSeen);
        }
        clientStat.latenciesMs.push(now - firstSeen);
      }
    });
  }

  await new Promise((resolve) => setTimeout(resolve, DURATION_MS));

  for (const ws of sockets) {
    ws.close();
  }

  const allLatencies = stats
    .flatMap((s) => s.latenciesMs)
    .sort((a, b) => a - b);
  const totalReceived = stats.reduce((sum, s) => sum + s.received, 0);
  const totalGaps = stats.reduce((sum, s) => sum + s.gaps, 0);
  const totalDups = stats.reduce((sum, s) => sum + s.duplicates, 0);
  const totalErrors = stats.reduce((sum, s) => sum + s.errors, 0);
  const connectedCount = stats.filter((s) => s.connected).length;

  console.log("[load-test] Summary:");
  console.log(`  Connected:  ${connectedCount}/${CLIENTS}`);
  console.log(`  Received:   ${totalReceived} ball frames`);
  console.log(`  Gaps:       ${totalGaps}`);
  console.log(`  Duplicates: ${totalDups}`);
  console.log(`  Errors:     ${totalErrors}`);
  console.log(`  p50:        ${percentile(allLatencies, 50)} ms`);
  console.log(`  p95:        ${percentile(allLatencies, 95)} ms`);
  console.log(`  p99:        ${percentile(allLatencies, 99)} ms`);

  if (totalGaps > 0 || totalDups > 0 || totalErrors > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("[load-test] fatal:", err);
  process.exit(1);
});
