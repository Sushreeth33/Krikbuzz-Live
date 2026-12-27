import { and, asc, desc, eq, gt, lte } from "drizzle-orm";
import type { Redis } from "ioredis";
import { WebSocket } from "ws";
import {
  WS_LIVE_BACKPRESSURE_LIMIT_BYTES,
  WS_RECONCILE_INTERVAL_MS,
  WS_REPLAY_PAGE_SIZE,
  WS_RING_SIZE,
  enforceWsFrameInvariant,
  type BallRecord,
  type WsBallEvent,
  type WsCommentaryUpdateEvent,
  type WsHelloEvent,
  type WsServerEvent,
} from "@krikbuzz/shared";

export const WS_MAX_REPLAY_GAP = 5_000;
import type { AppDatabase } from "../db/index.js";
import { balls, matches } from "../db/schema.js";
import { mapBallRow } from "../modules/engine/simulator.js";

export interface BallHistoryStore {
  matchExists?(matchId: string): Promise<boolean>;
  listMatchIds(): Promise<string[]>;
  getLatestSeq(matchId: string): Promise<number>;
  getLatestBalls(matchId: string, limit: number): Promise<BallRecord[]>;
  getBallsRange(
    matchId: string,
    afterSeq: number,
    upToSeq: number,
  ): Promise<BallRecord[]>;
  getBallsPage(
    matchId: string,
    afterSeq: number,
    limit: number,
  ): Promise<BallRecord[]>;
}

export function createPgBallHistoryStore(db: AppDatabase): BallHistoryStore {
  return {
    async matchExists(matchId: string): Promise<boolean> {
      const [row] = await db
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      return Boolean(row);
    },

    async listMatchIds(): Promise<string[]> {
      const rows = await db
        .select({ id: matches.id })
        .from(matches)
        .orderBy(asc(matches.id));
      return rows.map((r) => r.id);
    },

    async getLatestSeq(matchId: string): Promise<number> {
      const [row] = await db
        .select({ latestSeq: matches.latestSeq })
        .from(matches)
        .where(eq(matches.id, matchId))
        .limit(1);
      return row?.latestSeq ?? 0;
    },

    async getLatestBalls(matchId: string, limit: number): Promise<BallRecord[]> {
      const rows = await db
        .select()
        .from(balls)
        .where(eq(balls.matchId, matchId))
        .orderBy(desc(balls.seq))
        .limit(limit);
      return rows.reverse().map(mapBallRow);
    },

    async getBallsRange(
      matchId: string,
      afterSeq: number,
      upToSeq: number,
    ): Promise<BallRecord[]> {
      const rows = await db
        .select()
        .from(balls)
        .where(
          and(
            eq(balls.matchId, matchId),
            gt(balls.seq, afterSeq),
            lte(balls.seq, upToSeq),
          ),
        )
        .orderBy(asc(balls.seq));
      return rows.map(mapBallRow);
    },

    async getBallsPage(
      matchId: string,
      afterSeq: number,
      limit: number,
    ): Promise<BallRecord[]> {
      const rows = await db
        .select()
        .from(balls)
        .where(and(eq(balls.matchId, matchId), gt(balls.seq, afterSeq)))
        .orderBy(asc(balls.seq))
        .limit(limit);
      return rows.map(mapBallRow);
    },
  };
}

interface MatchHubState {
  matchId: string;
  ring: BallRecord[];
  lastSeq: number;
  clients: Set<WebSocket>;
  queue: Promise<void>;
}

export interface WsHubOptions {
  instanceId: string;
  historyStore: BallHistoryStore;
  ringSize?: number;
  replayPageSize?: number;
  reconcileIntervalMs?: number;
  backpressureLimitBytes?: number;
  onLeaderboardUpdate?: (matchId: string) => void;
}

function sendAsync(ws: WebSocket, payload: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (ws.readyState !== WebSocket.OPEN) {
      resolve(false);
      return;
    }
    ws.send(payload, (err) => {
      resolve(!err);
    });
  });
}

function serializeFrame(event: WsServerEvent | Record<string, unknown>): string {
  const safe = enforceWsFrameInvariant(
    event as { type: string } & Record<string, unknown>,
  );
  return JSON.stringify(safe);
}

function extractBallFromEvent(event: WsBallEvent): BallRecord | null {
  if (
    event.ball &&
    typeof event.ball === "object" &&
    typeof (event.ball as BallRecord).seq === "number"
  ) {
    return event.ball as BallRecord;
  }
  return null;
}

export class WsHub {
  private readonly instanceId: string;
  private readonly historyStore: BallHistoryStore;
  private readonly ringSize: number;
  private readonly replayPageSize: number;
  private readonly reconcileIntervalMs: number;
  private readonly backpressureLimitBytes: number;
  private readonly onLeaderboardUpdate?: (matchId: string) => void;
  private readonly states = new Map<string, MatchHubState>();
  private reconcileTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(options: WsHubOptions) {
    this.instanceId = options.instanceId;
    this.historyStore = options.historyStore;
    this.ringSize = options.ringSize ?? WS_RING_SIZE;
    this.replayPageSize = options.replayPageSize ?? WS_REPLAY_PAGE_SIZE;
    this.reconcileIntervalMs =
      options.reconcileIntervalMs ?? WS_RECONCILE_INTERVAL_MS;
    this.backpressureLimitBytes =
      options.backpressureLimitBytes ?? WS_LIVE_BACKPRESSURE_LIMIT_BYTES;
    this.onLeaderboardUpdate = options.onLeaderboardUpdate;
  }

  private getOrCreateState(matchId: string): MatchHubState {
    let state = this.states.get(matchId);
    if (!state) {
      state = {
        matchId,
        ring: [],
        lastSeq: 0,
        clients: new Set<WebSocket>(),
        queue: Promise.resolve(),
      };
      this.states.set(matchId, state);
    }
    return state;
  }

  private appendBallToRing(state: MatchHubState, ball: BallRecord): boolean {
    if (ball.seq <= state.lastSeq) {
      return false;
    }
    state.ring.push(ball);
    if (state.ring.length > this.ringSize) {
      state.ring.splice(0, state.ring.length - this.ringSize);
    }
    state.lastSeq = ball.seq;
    return true;
  }

  private broadcastRaw(state: MatchHubState, payload: string): void {
    for (const client of state.clients) {
      if (client.readyState !== WebSocket.OPEN) {
        state.clients.delete(client);
        continue;
      }
      // 1 MB backpressure cutoff applies strictly to live fan-out only.
      if (client.bufferedAmount > this.backpressureLimitBytes) {
        state.clients.delete(client);
        client.terminate();
        continue;
      }
      client.send(payload);
    }
  }

  private enqueue(matchId: string, task: (state: MatchHubState) => Promise<void>): Promise<void> {
    const state = this.getOrCreateState(matchId);
    const next = state.queue.then(() => task(state)).catch((err) => {
      console.error(`[ws-hub] queue error for match=${matchId}:`, err);
    });
    state.queue = next;
    return next;
  }

  public getLastSeq(matchId: string): number {
    return this.states.get(matchId)?.lastSeq ?? 0;
  }

  public getRingSnapshot(matchId: string): readonly BallRecord[] {
    return this.states.get(matchId)?.ring ?? [];
  }

  public getClientCount(matchId: string): number {
    return this.states.get(matchId)?.clients.size ?? 0;
  }

  public getTotalClientCount(): number {
    let total = 0;
    for (const state of this.states.values()) {
      total += state.clients.size;
    }
    return total;
  }

  /**
   * Warms the 1,000-ball ring buffer from PostgreSQL for all matches on boot.
   */
  public async warmUp(matchIds?: string[]): Promise<void> {
    const ids = matchIds ?? (await this.historyStore.listMatchIds());
    for (const matchId of ids) {
      const state = this.getOrCreateState(matchId);
      const latest = await this.historyStore.getLatestBalls(
        matchId,
        this.ringSize,
      );
      state.ring = [];
      state.lastSeq = 0;
      for (const ball of latest) {
        this.appendBallToRing(state, ball);
      }
      const dbLatestSeq = await this.historyStore.getLatestSeq(matchId);
      if (dbLatestSeq > state.lastSeq) {
        state.lastSeq = dbLatestSeq;
      }
    }
  }

  /**
   * Processes an incoming event from Redis Pub/Sub (or local publisher).
   * Ordering and DB gap-filling are strictly serialized per match via a promise queue.
   */
  public handlePubSubEvent(
    matchId: string,
    rawEvent: WsServerEvent | Record<string, unknown>,
  ): Promise<void> {
    return this.enqueue(matchId, async (state) => {
      const event = enforceWsFrameInvariant(
        rawEvent as { type: string } & Record<string, unknown>,
      );

      if (event.type === "ball") {
        const ballEvent = event as WsBallEvent;
        const incomingSeq = ballEvent.seq;
        if (typeof incomingSeq !== "number" || !Number.isInteger(incomingSeq)) {
          return;
        }
        if (incomingSeq <= state.lastSeq) {
          return;
        }

        // Gap detected: load missing rows [lastSeq + 1 .. incomingSeq] from DB first.
        if (incomingSeq > state.lastSeq + 1) {
          const missing = await this.historyStore.getBallsRange(
            matchId,
            state.lastSeq,
            incomingSeq,
          );
          for (const dbBall of missing) {
            if (this.appendBallToRing(state, dbBall)) {
              const frame =
                dbBall.seq === incomingSeq
                  ? serializeFrame({ ...ballEvent, seq: dbBall.seq, ball: dbBall })
                  : serializeFrame({
                      type: "ball",
                      seq: dbBall.seq,
                      ball: dbBall,
                    });
              this.broadcastRaw(state, frame);
            }
          }
          // If the event's ball itself wasn't returned yet by DB (e.g. replica lag/test),
          // append it directly when it continues sequentially.
          const extracted = extractBallFromEvent(ballEvent);
          if (extracted && extracted.seq === state.lastSeq + 1) {
            if (this.appendBallToRing(state, extracted)) {
              this.broadcastRaw(state, serializeFrame(ballEvent));
            }
          }
          return;
        }

        const extracted = extractBallFromEvent(ballEvent);
        if (extracted) {
          if (this.appendBallToRing(state, extracted)) {
            this.broadcastRaw(state, serializeFrame(ballEvent));
          }
        } else {
          // Even if a lightweight ball event lacked `ball`, advance lastSeq & fan out.
          state.lastSeq = incomingSeq;
          this.broadcastRaw(state, serializeFrame(ballEvent));
        }
        return;
      }

      if (event.type === "commentary_update") {
        const update = event as unknown as WsCommentaryUpdateEvent;
        const target = state.ring.find((b) => b.seq === update.ballSeq);
        if (target) {
          target.commentary = update.commentary;
          target.commentarySource = update.commentarySource;
          if (update.commentaryTranslations) {
            target.commentaryTranslations = update.commentaryTranslations;
          }
        }
        this.broadcastRaw(state, serializeFrame(update as unknown as WsServerEvent));
        return;
      }

      if (event.type === "leaderboard_update") {
        this.onLeaderboardUpdate?.(matchId);
      }

      // All non-ball events (chat, leaderboard_update, innings_summary, prediction_window, match_reset)
      // are already stripped of any top-level `seq` by enforceWsFrameInvariant.
      this.broadcastRaw(state, serializeFrame(event));
    });
  }

  /**
   * Periodic DB check to recover from any dropped final Pub/Sub frame.
   */
  public async reconcileMatch(matchId: string): Promise<number> {
    let recovered = 0;
    await this.enqueue(matchId, async (state) => {
      const dbLatest = await this.historyStore.getLatestSeq(matchId);
      if (dbLatest <= state.lastSeq) {
        return;
      }
      const missing = await this.historyStore.getBallsRange(
        matchId,
        state.lastSeq,
        dbLatest,
      );
      for (const ball of missing) {
        if (this.appendBallToRing(state, ball)) {
          recovered += 1;
          this.broadcastRaw(
            state,
            serializeFrame({
              type: "ball",
              seq: ball.seq,
              ball,
            }),
          );
        }
      }
    });
    return recovered;
  }

  public startReconciliation(): void {
    if (this.reconcileTimer || this.closed) {
      return;
    }
    this.reconcileTimer = setInterval(() => {
      for (const matchId of this.states.keys()) {
        void this.reconcileMatch(matchId);
      }
    }, this.reconcileIntervalMs);
    this.reconcileTimer.unref();
  }

  public async attachRedisSubscriber(redisSub: Redis): Promise<void> {
    redisSub.on("pmessage", (_pattern: string, channel: string, message: string) => {
      // Channel format: match:<matchId>:events
      const parts = channel.split(":");
      if (parts.length !== 3 || parts[0] !== "match" || parts[2] !== "events") {
        return;
      }
      const matchId = parts[1];
      if (!matchId) return;
      try {
        const parsed = JSON.parse(message) as WsServerEvent;
        void this.handlePubSubEvent(matchId, parsed);
      } catch (err) {
        console.error(`[ws-hub] malformed Pub/Sub JSON on ${channel}:`, err);
      }
    });

    await redisSub.psubscribe("match:*:events");
  }

  /**
   * Zero-gap, zero-duplicate WebSocket connection handler:
   * 1. Send `hello` (`instanceId`, `lastSeq`, NO top-level `seq`).
   * 2. If `since` is older than the ring's oldest `seq`, stream older balls
   *    from PostgreSQL in pages of 100, awaiting every `ws.send()` callback.
   * 3. In ONE synchronous JS turn (no `await`), send remaining ring balls
   *    with `seq > cursor` and register the socket in the live room.
   */
  public async handleConnection(
    ws: WebSocket,
    matchId: string,
    sinceRaw: number,
  ): Promise<void> {
    // Prevent allocating hub state or polling loops for nonexistent match IDs.
    if (!this.states.has(matchId) && this.historyStore.matchExists) {
      const exists = await this.historyStore.matchExists(matchId);
      if (!exists) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1008, `Unknown match "${matchId}"`);
        }
        return;
      }
    }

    const state = this.getOrCreateState(matchId);
    const since =
      Number.isFinite(sinceRaw) && sinceRaw >= 0 ? Math.floor(sinceRaw) : 0;

    ws.on("close", () => {
      state.clients.delete(ws);
    });
    ws.on("error", () => {
      state.clients.delete(ws);
    });

    const hello: WsHelloEvent = {
      type: "hello",
      instanceId: this.instanceId,
      lastSeq: state.lastSeq,
    };

    const helloOk = await sendAsync(ws, serializeFrame(hello));
    if (!helloOk || ws.readyState !== WebSocket.OPEN) {
      return;
    }

    // If client reports a seq higher than server's lastSeq (e.g. DB reset),
    // client uses hello.lastSeq to detect reset and reload snapshot.
    if (since > state.lastSeq) {
      state.clients.add(ws);
      return;
    }

    let cursor = since;

    // Guard unbounded replay when `since` is far behind the server head.
    // Replay gaps up to WS_MAX_REPLAY_GAP (5,000 balls) page cleanly from DB;
    // gaps exceeding WS_MAX_REPLAY_GAP send ONLY `match_reset` (no un-backpressured
    // ring dump that could rewind or flood the client).
    const maxReplayWindow = Math.max(this.ringSize, WS_MAX_REPLAY_GAP);
    const oldestInRing = state.ring[0]?.seq;
    if (
      oldestInRing !== undefined &&
      state.lastSeq - cursor > maxReplayWindow &&
      cursor < oldestInRing - 1
    ) {
      const resetOk = await sendAsync(
        ws,
        serializeFrame({
          type: "match_reset",
          lastSeq: state.lastSeq,
        }),
      );
      if (resetOk && ws.readyState === WebSocket.OPEN) {
        state.clients.add(ws);
      }
      return;
    }

    // Phase 1: Paged old history replay with backpressure checks.
    while (ws.readyState === WebSocket.OPEN) {
      const oldestInRing = state.ring[0]?.seq;
      if (oldestInRing === undefined || cursor >= oldestInRing - 1) {
        break;
      }

      const page = await this.historyStore.getBallsPage(
        matchId,
        cursor,
        this.replayPageSize,
      );
      if (page.length === 0) {
        break;
      }

      // Re-read ring oldest after await in case live traffic trimmed the ring.
      const currentOldest = state.ring[0]?.seq ?? Number.POSITIVE_INFINITY;
      let sentAny = false;
      for (const ball of page) {
        if (ball.seq <= cursor) continue;
        if (ball.seq >= currentOldest) {
          break;
        }
        if (ws.bufferedAmount > this.backpressureLimitBytes) {
          ws.terminate();
          return;
        }
        const ok = await sendAsync(
          ws,
          serializeFrame({
            type: "ball",
            seq: ball.seq,
            ball,
          }),
        );
        if (!ok) {
          return;
        }
        cursor = ball.seq;
        sentAny = true;
      }

      if (!sentAny || page.length < this.replayPageSize) {
        break;
      }
    }

    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }

    // Phase 2: SYNCHRONOUS ring-to-live handoff (zero `await` between loop & add).
    for (const ball of state.ring) {
      if (ball.seq > cursor) {
        if (ws.bufferedAmount > this.backpressureLimitBytes) {
          ws.terminate();
          return;
        }
        ws.send(
          serializeFrame({
            type: "ball",
            seq: ball.seq,
            ball,
          }),
        );
        cursor = ball.seq;
      }
    }
    state.clients.add(ws);
  }

  public close(): void {
    this.closed = true;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    for (const state of this.states.values()) {
      for (const client of state.clients) {
        client.terminate();
      }
      state.clients.clear();
    }
  }
}
