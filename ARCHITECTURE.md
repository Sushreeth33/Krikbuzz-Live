# Krikbuzz Live — System Architecture

Krikbuzz Live is a real-time, mobile-first T5 cricket match centre engineered for sub-second score fan-out, bounded reconnect replay, concurrent over-by-over predictions, moderated fan chat, and grounded AI features.

---

## 1. System Topology

The backend is packaged as a **single stateless/failover-capable Node.js image** deployed across two instances behind Caddy. Rather than introducing a separate single-point-of-failure worker container, both instances serve HTTP/WebSocket traffic while competing for a **PostgreSQL session advisory lock**; whichever instance holds the lock runs the match simulator and triggers post-ball work such as over-end settlement and innings summaries. Wicket Web Push notifications dispatch from whichever instance records the wicket (so standby admin-simulated wickets notify immediately too).

```mermaid
flowchart TD
    Client["Mobile-First React PWA<br/>(localStorage Snapshot · Single SW: Workbox + Push · Web Speech en-IN/hi-IN/te-IN)"]
    Caddy["Caddy Reverse Proxy<br/>(Single-Origin Auto-TLS · Static /dist · least_conn · Health Checks)"]
    App1["App Instance #1 (app-1)<br/>(Express + native ws + 1,000-Ball Ring + Gap Filler)<br/>★ Holds PG Advisory Lock → Simulator Leader"]
    App2["App Instance #2 (app-2)<br/>(Express + native ws + 1,000-Ball Ring + Gap Filler)<br/>Standby Leader (automatic failover if app-1 stops)"]
    Redis[("Redis 7<br/>• Pub/Sub: match:{id}:events<br/>• Atomic Lua Rate Limiter (5 msgs / 10s)<br/>• Ask Intent Cache &amp; ws:clients Hash")]
    PG[("PostgreSQL 16<br/>• Durable Source of Truth (8 tables + schema_migrations)<br/>• Dedicated pg.Client Advisory Lock<br/>• ACID Balls, Predictions, Commentary Cache")]
    Ext["External Services<br/>• Gemini Flash-Lite Fallback Chain<br/>• W3C VAPID Web Push"]

    Client <-->|"Single-Origin HTTPS / WSS"| Caddy
    Caddy <-->|"least_conn"| App1
    Caddy <-->|"least_conn"| App2

    App1 <-->|"redisPub + redisSub"| Redis
    App2 <-->|"redisPub + redisSub"| Redis
    App1 <--> PG
    App2 <--> PG
    App1 -.->|"Async AI & Push"| Ext
    App2 -.->|"Intent & Moderation"| Ext
```

### Runtime & Deployment Design
* **Single-Origin Reverse Proxy (Caddy):** Terminates TLS, serves the static Vite PWA build, and load-balances `/api/*` and `/ws` across `app-1` and `app-2` using `lb_policy least_conn` with active `/api/health` checks. Serving frontend, REST, and WebSockets on one origin eliminates CORS preflight overhead and simplifies Service Worker caching and Web Push.
* **Leader Election & Failover:** Each instance opens **one dedicated, non-pooled `pg.Client`** (isolated from Drizzle's connection pool) and attempts `pg_try_advisory_lock(LOCK_ID)` every 3 seconds. If the leader crashes or its dedicated client disconnects, PostgreSQL immediately releases the session lock and the standby instance takes over within 3 seconds.
* **Always-Live Demo & Admin Controls:** The `demo` simulator defaults to running on fresh boot and does not pause when the leader has 0 local WebSocket clients (standby viewers keep receiving live balls). Background AI commentary checks the cluster-wide `ws:clients` Redis hash (15s heartbeat TTL, dead instances lazily pruned). Admin Pause/Resume (`POST /api/demo/{toggle,pause,resume}`) is restricted to authenticated `admin` users (`401`/`403` otherwise) and syncs via Redis (`demo:manual_paused`).
* **Migrations & Seeding:** An advisory-locked startup runner (`apps/server/src/db/migrate.ts`, tracked in `schema_migrations`, skipped when `AUTO_MIGRATE=false`) applies `apps/server/drizzle/*.sql` in order (copied into the Docker runner stage), baselines `0000_young_metal_master.sql` if `schema_migrations` is empty and `public.balls` already exists, throws on missing migrations directory, and causes `index.ts` to log and `process.exit(1)` on failure. Initial matches (`demo`, `sandbox`) and the admin account are seeded manually via `node apps/server/dist/db/seed.js` (which rejects `replace_with` placeholders in `ADMIN_PASSWORD`).
* **Monorepo Structure:** TypeScript workspaces (`packages/shared`, `apps/server`, `apps/web`) share Zod validation schemas, WebSocket frame contracts, and pure cricket/scorecard functions so server and client state can never drift.

---

## 2. Data Model (PostgreSQL 16 + Drizzle ORM)

Illegal states (duplicate sequence numbers, double predictions under concurrent bursts, duplicate innings summaries) are prevented at the database constraint layer.

| Table | Key Columns, Constraints & Invariants |
| :--- | :--- |
| **`users`** | `id (UUID PK)`, `email (UNIQUE, lowercased)`, `password_hash (scrypt salt:hash)`, `name`, `role ('fan' \| 'admin', DEFAULT 'fan')`, `created_at`. Signup always ignores client-supplied roles. |
| **`matches`** | `id (TEXT PK: 'demo', 'sandbox')`, `team_a`, `team_b`, `status`, `cycle (INT DEFAULT 1)`, `current_innings`, `current_over`, `current_legal_ball`, `latest_seq (INT DEFAULT 0)`, `max_overs (5)`, `target`, `open_cycle`, `open_innings`, `open_over`. |
| **`balls`** | `id (BIGSERIAL PK)`, `match_id (FK)`, `cycle`, `seq (INT NOT NULL)`, `innings`, `over_number`, `ball_in_over`, `is_legal`, `runs_bat`, `extras`, `extra_type`, `is_wicket`, `wicket_type`, `player_out`, `striker`, `non_striker`, `bowler`, `commentary`, `commentary_source ('ai' \| 'template')`, `translations (JSONB)`, `created_at`. **Constraints:** `UNIQUE (match_id, seq)`, `INDEX (match_id, seq ASC)`, `INDEX (match_id, cycle, seq ASC)`. |
| **`predictions`** | `id (UUID PK)`, `match_id (FK)`, `cycle`, `user_id (FK)`, `innings`, `over_number`, `bucket ('0-5' \| '6-10' \| '11+')`, `points_awarded`, `is_void (BOOL DEFAULT false)`, `created_at`. **Constraint:** `UNIQUE (match_id, cycle, user_id, innings, over_number)`. |
| **`chat_messages`** | `id (UUID PK)`, `match_id (FK)`, `user_id (FK)`, `user_name`, `text`, `created_at`. **Index:** `(match_id, created_at DESC)`. |
| **`innings_summaries`** | `id (UUID PK)`, `match_id (FK)`, `cycle`, `innings`, `headline`, `summary`, `highlights (JSONB)`, `created_at`. **Constraint:** `UNIQUE (match_id, cycle, innings)`. |
| **`push_subscriptions`** | `id (UUID PK)`, `user_id (FK)`, `match_id (FK)`, `endpoint (UNIQUE)`, `p256dh`, `auth`, `last_sent_at`, `created_at`. |
| **`commentary_cache`** | `input_hash (TEXT PK)`, `line (TEXT NOT NULL)`, `created_at`. Stores the English line or JSON-encoded `{ en, hi, te }` bundle keyed by a deterministic hash of the ball's structured input (legacy plain-text rows remain readable). |

### Monotonic `seq` Across Looping Matches
For the continuously looping `demo` match, truncating `balls` or resetting `seq = 1` breaks reconnecting clients holding a higher `lastSeq`. Instead, each completed match increments `matches.cycle` and resets innings/score state while **`seq` remains strictly monotonically increasing forever**. Live scorecards and Q&A scope queries to `cycle = match.cycle`, while the cumulative leaderboard aggregates across all cycles.

---

## 3. Redis Keyspace

Each server instance maintains **two** `ioredis` connections (`redisPub` for commands/publishing and `redisSub` dedicated to subscriber mode).

| Key Pattern | Type | Purpose |
| :--- | :--- | :--- |
| `match:{id}:events` | **Pub/Sub** | Cross-instance fan-out of pre-serialized JSON frames (`ball`, `commentary_update`, `chat`, `leaderboard_update`, `innings_summary`, `match_reset`, `prediction_window`). |
| `rl:chat:{userId}` | **Sorted Set** | Atomic Lua sliding-window rate limiter (5 messages / 10,000 ms, `EXPIRE 15`). Uses **Redis server `TIME`** and **unique members (`timestamp:randomId`)** so parallel requests in the same millisecond never overwrite each other. |
| `ask:intent:{hash}` | **String** | Caches parsed `{ intent, player?, team?, innings?, over? }` for normalized questions (TTL 24h). Answers are always computed live from PostgreSQL so stats are never stale. |
| `ws:clients` | **Hash** | Maps `instanceId -> "<count>:<updatedAtMs>"` so the leader checks cluster-wide viewers without `KEYS *`; entries older than 15s are ignored and lazily pruned. |

---

## 4. Real-Time Hub & Bounded Replay Protocol

The WebSocket layer uses native **`ws`** (RFC 6455) at `/ws?matchId=<id>&since=<seq>`. Only `type: "ball"` frames carry a top-level `seq` field; auxiliary events (`commentary_update`, `hello`, `match_reset`) use `ballSeq` or `lastSeq` so clients asserting monotonic `seq` never see out-of-order or repeated values.

```mermaid
flowchart LR
    S1["1. Boot &amp; Gap Filler<br/>Warm 1,000-ball ring from PG<br/>Queue Pub/Sub; if seq &gt; last+1<br/>fill gap from PG + 4s poll"]
    S2["2. Paged Old Replay<br/>Up to 5,000-ball gap:<br/>fetch 100 rows from PG,<br/>await send cb, advance since"]
    S3["3. Sync Ring Handoff<br/>In ONE synchronous tick:<br/>send ring balls &gt; since AND<br/>add socket to live room"]
    S4["4. Live Fan-Out<br/>30s ping/pong heartbeat<br/>1 MB bufferedAmount cutoff<br/>Client ignores seq &lt;= lastSeq"]

    S1 --> S2 --> S3 --> S4
```

### Ordering, Replay & Backpressure Guarantees
1. **Boot Warmup & In-Ring Patching:** On startup, each hub loads the latest 1,000 balls per match from PostgreSQL into an in-memory ring buffer. When `commentary_update` arrives, the hub patches the matching ball in-ring so future reconnecting clients receive the enriched AI commentary. When `leaderboard_update` arrives over Redis Pub/Sub, every instance invalidates its local leaderboard cache.
2. **Hub-Enforced Ordering & Gap Fill:** Incoming Redis Pub/Sub ball frames pass through a **per-match promise queue**. If `seq <= lastSeq`, the frame is ignored. If `seq > lastSeq + 1`, the hub loads the missing rows from PostgreSQL and fans them out in order before forwarding the new ball. A periodic check against `matches.latest_seq` recovers if the final Pub/Sub message was dropped.
3. **Bounded Replay & Synchronous Handoff:**
   * Gaps up to **`WS_MAX_REPLAY_GAP = 5,000` balls** replay cleanly: if `since` is older than the hub's 1,000-ball ring, the hub streams pages of **100 balls** from PostgreSQL, awaiting each `ws.send` callback.
   * Gaps exceeding **5,000 balls** emit **only** `match_reset` (no ring dump) and keep the socket joined to the live room so the client reloads via HTTP snapshot without missing subsequent deliveries.
   * Once `since` is inside the ring, the hub slices all balls with `seq > since`, sends them, and adds the socket to the live room **within a single synchronous Node.js event-loop tick**—preventing live balls from slipping between replay and subscription.
4. **Connection Hygiene:** 30-second server `ws.ping()`/`pong` heartbeats reap half-open sockets. A **1 MB** `bufferedAmount` cutoff terminates slow consumers across **live fan-out, paged replay, and ring handoff**. Clients reconnect with jittered exponential backoff and deduplicate via `seq <= state.lastSeq`.

---

## 5. Simulation, Cricket Rules & Concurrency Control

* **Planned-Schedule Loop:** The leader ticks every **2.5 seconds** anchored to `plannedTime + 2500ms` (preventing DB-write drift past 3 seconds) with zero pauses between innings or cycles. Ten seeded 5-over scripts (`cycle % 10`) drive the `demo` match; a separate `sandbox` match is driven exclusively by `POST /api/matches/:id/simulate` for deterministic testing.
* **Pure Cricket Engine & Validation (`packages/shared` + `simulator.ts`):**
  * Innings end on **target chased**, **10 wickets**, or **5 legal overs**.
  * Overs advance on legal deliveries only (`extra_type NOT IN ('wide', 'noball')`), formatted strictly as `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`.
  * `player_out` explicitly records the dismissed batter (handling non-striker run-outs); run-outs do not credit the bowler; byes and leg-byes are not charged to the bowler; wides are not counted as balls faced.
  * **Merged-ball, roster & free-hit allowlist:** `simulator.ts` clears conflicting scripted fields when an admin overrides `extraType`, validates the final merged ball against `simulateBallOverrideSchema`, validates overridden `striker`/`nonStriker`/`bowler` against active team rosters, rejects `resolvedStriker === resolvedNonStriker` (`400`), validates overridden `playerOut` against the batting roster and batters at the crease (`400`), and enforces a strict **free-hit allowlist** (persisting across sequential wides/no-balls until a legal delivery: **only** `run_out` is valid on a free hit; every other dismissal string is rejected with `400` on overrides and suppressed on scripted deliveries).
* **Prediction Locking & Settlement:**
  * Ball ingestion locks the `matches` row **`FOR UPDATE`**; prediction submissions lock **`FOR SHARE`** so concurrent fans do not block each other while still serializing cleanly against an over start.
  * Predictions are accepted for any unstarted future over in the current innings (rolling `{ innings: 1, over: 1 }` into `cycle + 1` during the final over of a cycle) and rejected with `409 Conflict` once started or duplicated.
  * On the 6th legal ball or an early innings finish, completed and partial overs are scored (`10` exact bucket, `3` adjacent bucket, `0` opposite), and predictions for unstarted overs are marked `is_void = true`.

---

## 6. AI Architecture & Grounding

All LLM calls share an ordered 8-model fallback chain led by `gemini-3.5-flash-lite` (`thinking_level: MINIMAL`) with per-call timeouts, cooldowns, Zod output validation, and deterministic fallbacks. `dns.setDefaultResultOrder('ipv4first')` is set at boot to avoid container IPv6 egress stalls.

### 6.1 Grounded "Ask the Match" (18-Intent Router)
Rather than letting an LLM generate numbers or SQL, the model is restricted strictly to **intent classification**; deterministic code computes every statistic from PostgreSQL. Ask never writes free-text stats, though intent classification/routing can still misroute an ambiguous question.

```mermaid
flowchart LR
    A1["1. Fast Path &amp; Cache<br/>Common Regex Fast Path<br/>HI/TE Deterministic Routing<br/>Redis ask:intent:{hash}"]
    A2["2. Gemini Intent Router<br/>Strict Zod JSON (18 intents)<br/>{ intent, player?, over? }<br/>Zero numbers written by LLM"]
    A3["3. Deterministic Query<br/>Squad/Alias Name Match<br/>Exact SQL / TS stats on<br/>current match cycle"]
    A4["4. Template / Refusal<br/>Fill verified sentence<br/>unknown → Fixed refusal<br/>Never writes free-text stats"]

    A1 --> A2 --> A3 --> A4
```

* **18 Supported Intents:** `top_scorer`, `best_bowler`, `score`, `run_rate`, `required_rate`, `target`, `batter_stats`, `bowler_stats`, `last_over`, `last_wicket`, `extras`, `sixes_count`, `fours_count`, `who_got_out`, `current_batters`, `partnership`, `over_runs`, and `unknown` (fixed refusal). Out-of-scope/historical queries, unknown English/Hindi/Telugu players (including bare-name queries like `"Kohli score"` and multi-token surname checks like `"Virat Kohli"` vs `"Virat Menon"`), and unresolvable HI/TE names are refused without returning a team total. `"last over"` resolves to the previous completed over; `"this over"` resolves to the current over and reports if no ball has been bowled yet. `unknown` classifications are never cached in Redis.

### 6.2 Commentary, Moderation & Innings Summary
* **Non-Blocking Multi-Language Commentary:** Balls are persisted and broadcast immediately (`<50ms`) with a template fallback (`commentary_source = 'template'`). Asynchronously (when cluster-wide viewers > 0), the leader checks `commentary_cache` by ball-input hash (preserving JSON `{ en, hi, te }` bundles so repeated scripted deliveries retain Hindi and Telugu translations); on cache miss, key deliveries (`4`, `6`, `W`) request `{"en","hi","te"}` in one Gemini JSON call with localized player names, validate ASCII numeric tokens via `verifyGeneratedNumbers()` (ASCII digits only; localized non-ASCII numerals are not parsed), persist to `commentary_cache` and `balls.translations`, patch the hub ring, and publish `commentary_update`.
* **Two-Tier Chat Moderation:** Atomic Redis Lua rate limit (`429`) → Tier 1 English + Hindi/Hinglish/Devanagari + Telugu (romanized + script) filter (`422`, masking benign proper nouns like `MC Stan` and `Niki Lauda`) → Tier 2 single-model Gemini structured JSON check (`maxModels: 1`, `1.5s` timeout, `skipCooldownOnTimeout: true`). Provider safety blocks explicitly return **HTTP `422`**; timeouts fail closed on threatening phrases (never bare words like `kill`, `bomb`, or `stab`) and otherwise allow.
* **Innings Summary:** Code computes totals, top batters/bowlers, and selects 3 turning-point highlights by deterministic score (wickets, highest-scoring over, best partnership). Gemini formats 1 headline and 1 concise sentence per highlight, validated by Zod and `verifyGeneratedNumbers()` (ASCII digits only) with a deterministic template fallback.

---

## 7. Security, PWA & Client Architecture

* **Authentication & Security:** Async `crypto.scrypt` with per-user salt and constant-time comparison (off the main event loop), pinned `HS256` JWTs (**`24h`** default expiry, configurable via `JWT_EXPIRES_IN`), live DB user/role verification on `requireAuth` (demoted/deleted admins lose access immediately), hardcoded `role = 'fan'` on signup, `app.set("trust proxy", 1)`, **`100 / 15 min`** post-validation signup rate limiter (with `.unref()` TTL pruning), production boot refusal for missing/short/`replace_with`/placeholder `JWT_SECRET` and `ADMIN_PASSWORD`, `docker-compose.yml` requiring `POSTGRES_PASSWORD`, `JWT_SECRET`, and `ADMIN_PASSWORD`, `404`/WS `1008` for unknown `matchId`, bounded request/WebSocket payload sizes, and plain-text-only chat rendering.
* **Mobile-First UI & Accessibility:** Sticky live scoreboard above six tabs (**Match Info**, **Live**, **Scorecard**, **Stats**, **Predictions**, **Chat**). Initial load fetches a `GET /api/matches/:id` snapshot before opening `/ws?since=snapshot.lastSeq`; match switches clear `snapshot` and reset the WS cursor so the old match's `seq` is never sent. `AuthModal` pins `onClose` in a ref so incoming balls never steal input focus. Explicit loading, empty, and error states; semantic controls; visible keyboard focus; and a polite ARIA live region announcing wickets and boundaries only.
* **Offline PWA:** `vite-plugin-pwa` (`injectManifest`) combines Workbox app-shell precaching (`ignoreURLParametersMatching: [/^matchId$/]`, single fetch listener with no duplicate `respondWith`, real PNG icons `icon-192.png`, `icon-512.png`, `badge-96.png`, excluding `/api/*` and `/ws`) and custom W3C Push handling in one Service Worker. Full hydrated `balls` snapshots persist to `localStorage` for instant offline rendering and seamless `?since=lastSeq` catch-up on reconnect.
* **Wicket Push & Voice Ask:** W3C `web-push` (VAPID) dispatches from whichever instance records a wicket (no time throttle; deduplicated strictly by `matchId:seq` so consecutive wickets 2.5s apart both notify), with parallel chunked delivery (`Promise.allSettled`, batches of 25), SSRF HTTPS push endpoint allowlist (`400` otherwise), `404` on unknown `matchId`, instant test push on subscribe (3s timeout + failure logging), PNG `icon`/`badge`, notification `tag` deduplication, `(userId, matchId)` scoped `GET /api/push/status`, and automatic `404`/`410` subscription cleanup. Voice Ask uses the browser Web Speech API (`en-IN` / `hi-IN` / `te-IN`) into the editable Ask input with roster alias matching and language-matched speech synthesis read-aloud.

---

## 8. Scaling to 100,000 Concurrent Fans

On a single 2 GB VM, vertical limits are reached well before 100,000 concurrent sockets. Scaling to 100k fans surfaces bottlenecks in the following order:

1. **Fan Chat Broadcast Amplification ($O(N \times M)$):** At 50 chat messages/sec across 100,000 fans, per-message fan-out requires **5 million WebSocket frames/sec** (125× the ball broadcast rate). *Mitigation:* shard chat into virtual rooms (500–1,000 fans/room) or flush batched chat digests every 500ms.
2. **Connections & Egress Bandwidth:** A 400-byte ball frame to 100,000 sockets is 40 MB per ball (~128 Mbps sustained). *Mitigation:* horizontally scale stateless WS gateway nodes behind an L4 load balancer, raise Linux `ulimit -n` / `somaxconn`, and pre-serialize JSON once per node.
3. **Reconnect Thundering Herds:** Carrier blips causing 30,000 simultaneous reconnects will exhaust PostgreSQL `max_connections`. *Mitigation:* serve recent replays from hub memory rings, enforce client jittered exponential backoff, and place PgBouncer in transaction-pooling mode in front of PostgreSQL.
4. **Prediction Write Bursts:** Thousands of writes in a narrow over window contend on the database. *Mitigation:* queue and batch inserts while preserving the `UNIQUE` constraint.
5. **LLM Rate Limits & Cost:** Ball commentary is $O(1)$ per ball regardless of fan count, but Q&A and chat moderation scale with users. *Mitigation:* intent caching, local ONNX toxicity classification on the hot path (reserving LLM calls for borderline scores), and per-user quotas.

---

## 9. Key Architectural Trade-offs (ADRs)

| Decision | Chosen Approach | Trade-off & Rationale |
| :--- | :--- | :--- |
| **WebSocket Layer** | Native `ws` over Socket.IO | Matches the raw `/ws?matchId=&since=` contract with minimal frame overhead and zero custom handshake lock-in. |
| **Database** | PostgreSQL 16 over MongoDB | Provides DB-level `UNIQUE` constraints for concurrent predictions, `FOR SHARE`/`FOR UPDATE` row locking, advisory locks for failover, and exact relational aggregations. |
| **Process Model** | 1 App Image + PG Advisory Lock over Separate Worker | Eliminates a single-point-of-failure worker container and simplifies deployment while giving automatic leader failover. |
| **Q&A Grounding** | 18-Intent Router over Free-Form LLM + Guardrail | Ask never writes free-text stats (all numbers come from PostgreSQL templates), though intent classification can still misroute an ambiguous question. |
| **Replay Store** | Per-Hub 1,000-Ball Ring + PG Paging over Redis Streams | Avoids maintaining a second durable log in Redis while enabling single-tick synchronous replay-to-live handoffs in Node.js. |