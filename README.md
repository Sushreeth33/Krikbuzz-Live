# Krikbuzz Live

**Live Demo:** https://krikbuzz-sushreeth.duckdns.org  
*(HTTPS/WSS single-origin via Caddy on an Indian-region VM — baseline 50-client remote WSS p99: **313 ms**, 0 gaps / 0 dups)*

Real-time rapid T5 cricket streaming center built as a **stateful, fault-tolerant streaming system first** and an AI application second. Single TypeScript monorepo (`packages/shared`, `apps/server`, `apps/web`) deployed as **5 Docker containers (2 app replicas from 1 image, plus Caddy, PostgreSQL, and Redis)** behind Caddy with PostgreSQL advisory-lock leader failover, Redis Pub/Sub fan-out, and deterministic stats routing with grounded AI.

---

## Architecture

```mermaid
flowchart TD
    Client["Mobile-First React PWA<br/>(Full-Balls localStorage Snapshot · Single SW: Workbox + Push · Voice Ask en-IN/hi-IN/te-IN)"]
    Caddy["Caddy Reverse Proxy<br/>(Single-Origin Auto-TLS · Static /dist · least_conn · /api/health)"]
    App1["app-1 (Leader / Standby)<br/>(Express + native ws + 1000-Ball Ring + Gap Filler)<br/>Holds PG Advisory Lock → Always-Live 2.5s Demo Loop"]
    App2["app-2 (Standby / Leader)<br/>(Same Docker Image + 1000-Ball Ring + Gap Filler)<br/>Auto-takes lock in &lt;3s if leader stops"]
    Redis[("Redis 7<br/>• Pub/Sub: match:{id}:events<br/>• Lua RL: 5 msgs / 10s (TIME + unique members)<br/>• Ask Intent Cache (24h TTL) &amp; Cluster WS Count")]
    PG[("PostgreSQL 16 (8 Tables + schema_migrations)<br/>• Source of Truth + ACID monotonic seq<br/>• Dedicated pg.Client Advisory Lock<br/>• FOR SHARE / FOR UPDATE Prediction Locking")]
    Ext["External Services<br/>• Gemini Flash-Lite Fallback Chain (thinking_level: MINIMAL)<br/>• W3C VAPID Web Push"]

    Client <-->|"Single-Origin HTTP(S) / WS(S)"| Caddy
    Caddy <-->|"least_conn"| App1
    Caddy <-->|"least_conn"| App2
    App1 <-->|"redisPub + redisSub"| Redis
    App2 <-->|"redisPub + redisSub"| Redis
    App1 <--> PG
    App2 <--> PG
    App1 -.->|"Commentary / Intent / Mod / Push"| Ext
    App2 -.->|"Intent / Mod / Push"| Ext
```

### Core Engineering Guarantees
- **Single-image dual-instance HA & always-live demo:** Both `app-1` and `app-2` run the exact same image. Each opens one **dedicated, non-pooled `pg.Client`** (`apps/server/src/db/advisoryLock.ts`) attempting `pg_try_advisory_lock`. The demo simulator **defaults to running on fresh boot** and does not pause ball delivery when the leader has 0 local WebSocket clients (so viewers on the standby instance keep receiving live balls). Background AI commentary checks the **cluster-wide Redis viewer count** (single `ws:clients` hash, `15s` heartbeat TTL with dead-instance pruning, deleted on shutdown). Admin Pause/Resume controls sync via Redis (`demo:manual_paused`) and are restricted to authenticated `admin` users (`401`/`403` otherwise); guests and fans see a read-only `"Match paused by admin"` notice when paused.
- **Bounded-replay, idempotent WebSocket streaming:** Native RFC 6455 `ws` server (never Socket.IO) with a per-hub **1,000-ball memory ring** warmed from PostgreSQL on boot, per-match promise queue with DB gap-filling (`seq > lastSeq + 1`), 4s DB reconciliation check, 100-ball paged DB replay with `bufferedAmount` backpressure checks, synchronous single-tick ring-to-live handoff, 30s `ping`/`pong`, and a **1 MB** `bufferedAmount` cutoff. Connections for unknown `matchId`s close with code `1008` without creating hub state or polling loops. Explicit `since` replay gaps up to **`WS_MAX_REPLAY_GAP = 5,000`** page cleanly from PostgreSQL; gaps beyond 5,000 emit **only** `match_reset` (no ring dump) so clients resync cleanly via HTTP snapshot. Clients reset their WS `seq` cursor on match switch and loop `GET /balls` while `hasMore === true`.
- **Atomic concurrency, validation & security:**
  - Async Node `crypto.scrypt` password hashing (per-user salt + `timingSafeEqual`), pinned `HS256` JWTs (**`24h`** default expiry, configurable via `JWT_EXPIRES_IN`), live DB user/role verification on `requireAuth` (demoted/deleted admins lose access immediately without waiting for token expiry), hardcoded `role = 'fan'` on signup (duplicate emails return `409`), and production boot refusal for missing, short (`< 24` chars), or placeholder `JWT_SECRET` values (including `.env.example` placeholders).
  - `docker-compose.yml` requires `POSTGRES_PASSWORD`, `JWT_SECRET`, and `ADMIN_PASSWORD` explicitly with zero hardcoded defaults.
  - `app.set("trust proxy", 1)` for real client IP limiting behind Caddy; signup rate limit defaults to **`100 / 15 min`** (counted **after** Zod validation so typos don't burn quota); periodic `.unref()` TTL pruning on all in-memory rate-limiter `Map`s.
  - Strict **next-open-over** prediction locking (`.for('share')` vs `.for('update')`), settled in a single set-based SQL `UPDATE ... CASE` statement with composite DB indexes (`0001_prediction_indexes.sql`).
  - **Merged-ball validation & free-hit allowlist:** `simulator.ts` clears conflicting scripted fields on override `extraType`, validates the final merged ball against `simulateBallOverrideSchema`, verifies overridden `striker`/`nonStriker`/`bowler` against active team rosters and `playerOut` against the batting roster/crease batters (`400` for unknown or colliding names), and enforces a strict **free-hit allowlist** after no-balls (persisting across sequential wides/no-balls until a legal delivery: **only** `run_out` is allowed on a free hit; all other dismissal strings return `400` on overrides and are suppressed on scripted deliveries). No-ball template commentary never contradicts the scoring engine.
  - Unknown `matchId` returns **`404`** (never `500`) across matches, chat, and leaderboard endpoints. Leaderboard responses cache for 10s (invalidated immediately on `leaderboard_update`).
  - Web Push subscription endpoint allowlist enforces `https:` and recognized push service hostnames (`fcm.googleapis.com`, `android.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`) to prevent SSRF (`400` otherwise).
- **Grounded AI & moderation:**
  - **Deterministic Ask + Structured Intent Classification:** Out-of-scope/historical queries (`"all-time tournament sixes"`, `"all time record"`, `"last season"`, weather, prompt injection) are refused before broad regexes. Dynamic team scope (`Mumbai` / `MM` / `"chasing side"`), innings scope (`innings 1/2`, `"this innings"`), over scope (`"this over"`, `"last over"`, `"over N"`), unknown-player lineup guards (`"Kohli"`, `"Kohli score"`, and Hindi/Telugu names), match-wide player stats, win probability, balls left, and wickets lost all resolve deterministically with zero Gemini key. **Hindi (Devanagari + Hinglish)** and **Telugu (script + romanized)** queries also route deterministically with localized replies. When unmatched, Gemini is called **strictly** for structured `{ intent, player, over }` JSON validated via `parsedIntentSchema` and cached in Redis (`intentCache`; `unknown` is never cached). Ask never writes free-text stats (all numbers come from PostgreSQL via deterministic templates), though intent classification can still misroute an ambiguous question.
  - **Numeric Grounding Verification:** `verifyGeneratedNumbers()` extracts ASCII numeric/score/over tokens (ASCII digits only; localized non-ASCII numerals are not parsed) from LLM-generated commentary and innings summaries and checks them against the verified facts allowlist; any invented number causes the output to be discarded in favor of the deterministic template.
  - **2-Tier Chat Moderation:** Tier 1 normalizes obfuscated spacing (`chu tiya`, `f u c k`, `m c`), leetspeak (`m@darchod`, `sh1t`), Devanagari abuse, and Telugu (romanized + script) abuse without cross-word space stripping (so phrases like `"what a grand innings"` and `"Brandish the bat!"` pass cleanly, and benign casual `"bc"` usage is allowed). Tier 2 makes a **single-model attempt** (`maxModels: 1`, `1.5s` timeout, `skipCooldownOnTimeout: true`) so moderation timeouts never poison the shared Gemini cooldown, and **fails closed** on high-risk borderline tokens if Gemini times out.
  - **Single-Call Multi-Language Commentary (`EN / HI / TE`):** Key deliveries (`4`, `6`, `W`) request `{"en","hi","te"}` in one Gemini JSON call with localized player names, persisted in PostgreSQL (`balls.translations` JSONB via `0002_ball_translations.sql`) and cached as JSON `{ en, hi, te }` bundles in `commentary_cache` so page reloads and repeated scripted deliveries retain AI translations.
- **Multi-Model Fallback Chain:** All AI calls share an ordered 8-model fallback chain (`gemini-3.5-flash-lite` → `3.1-flash-lite` → `3.6-flash` → `3.8-flash-lite` → `3.8-flash` → `4-hydrogen` → `2.0-flash` → `2.5-flash`) with per-call timeouts and in-memory cooldowns (60s transient `429`/`503`/timeout, 15m daily quota/`404`).
- **3 Bonus Features:**
  1. **Offline PWA:** `vite-plugin-pwa` (`injectManifest`) single Service Worker (`apps/web/src/sw.ts`) with real PNG icons (`icon-192.png`, `icon-512.png`, `badge-96.png`), Workbox precaching, and query-string offline navigation fallback (`/?matchId=...` → cached `index.html`). Persists full hydrated `balls` for **previously viewed matches** in `localStorage` so offline scorecards match live totals.
  2. **Wicket Web Push:** W3C VAPID push dispatched on any instance recording a wicket (including standby admin overrides), **no time throttle** (relies strictly on per-ball `matchId:seq` dedupe so consecutive wickets 2.5s apart both dispatch), chunked parallel delivery (`Promise.allSettled`, batches of 25), `404`/`410` stale cleanup, PNG notification `icon`/`badge`, deep-link click (`/?matchId=...`), and `(userId, matchId)` scoped status restore via `GET /api/push/status`.
  3. **Voice "Ask the Match" & Read-Aloud:** Browser Web Speech API mapped to active language (`en-IN` / `hi-IN` / `te-IN`), streaming interim transcripts, auto-submitting on final result, and optional `window.speechSynthesis` answer read-aloud matching the **returned answer's** language tag (falling back to `en-IN` for English replies).

---

## Monorepo Layout

```text
packages/shared/   Pure cricket rules, analytics, commentary templates, Zod schemas & WS invariants
apps/server/       Express REST API, native ws hub, Drizzle schema, auto-migrator, auth, simulator, AI & push
apps/web/          Mobile-first React + Vite + Tailwind v4 PWA
Caddyfile          Single-origin reverse proxy (least_conn, /api/health, persistent TLS volumes)
docker-compose.yml 5-container stack (caddy, app-1, app-2, postgres:16-alpine, redis:7-alpine)
```

---

## Local Quickstart (Docker Compose)

1. **Create `.env`** from `.env.example` and replace **every** placeholder secret:
   ```bash
   cp .env.example .env
   ```
   Set strong values for `POSTGRES_PASSWORD` (matching `DATABASE_URL`), `JWT_SECRET` (minimum 24 chars, non-placeholder), `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (required by `docker-compose.yml`; neither `JWT_SECRET` nor `ADMIN_PASSWORD` may contain `replace_with`). Optionally add `GEMINI_API_KEY` and VAPID keys (`npx web-push generate-vapid-keys`). Keep `SITE_ADDRESS=:80` for local HTTP.

2. **Build the web PWA bundle & start all 5 containers:**
   ```bash
   npm ci && npm run build -w @krikbuzz/shared && npm run build -w @krikbuzz/web
   docker compose up --build -d
   ```
   The **advisory-locked migration runner** (`apps/server/src/db/migrate.ts`, tracked in `schema_migrations`, toggleable via `AUTO_MIGRATE=false`) is wired to run on startup for `apps/server/drizzle/*.sql` (`0000`, `0001`, `0002`, ...) in order without racing between `app-1` and `app-2`.

   *Upgrading an existing Docker volume?* If logs show `column "translations" does not exist` or the demo stays paused from an older run, apply the idempotent SQL files, clear the stale pause key, and restart the app containers:
   ```bash
   docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < apps/server/drizzle/0001_prediction_indexes.sql
   docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < apps/server/drizzle/0002_ball_translations.sql
   docker compose exec redis redis-cli DEL demo:manual_paused
   docker compose restart app-1 app-2
   ```

3. **Seed `demo`, `sandbox`, and admin user** *(separate manual CLI step)*:
   ```bash
   docker compose exec app-1 node apps/server/dist/db/seed.js
   ```

4. **Open:** `http://localhost` (single origin via Caddy on port `80`). The demo match begins live immediately on boot; authenticated `admin` users can Pause/Resume from the Live tab sidebar.

For local development without Docker: `npm run dev` (Vite on `:5173` proxying `/api` and `/ws` to Express on `:4000`).

---

## Test Logins

`apps/server/src/db/seed.ts` seeds the `demo` and `sandbox` matches and (when `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set) the admin account only—no fan account is pre-seeded.

| Role | Email | Password | Notes |
| :--- | :--- | :--- | :--- |
| **Guest** | *(no login)* | *(none)* | Browse live scoreboard, Ask AI, Scorecard, Stats, read-only Chat, and Match Info |
| **Fan** | *(self-signup)* | *(chosen at signup)* | Sign up instantly via the UI (`POST /api/auth/signup`, forces `role = 'fan'`) to predict and chat |
| **Admin** | `admin@krikbuzz.local` *(default `ADMIN_EMAIL` in `.env.example`)* | `<provided-in-submission-form>` | Seeded from `.env` via `seed.js`; Pause/Resume `demo` and simulate balls on `sandbox` |

The `demo` match runs live automatically on fresh boot. Authenticated admins can Pause/Resume it from the Live tab sidebar or trigger deterministic deliveries on `sandbox` via `POST /api/matches/:id/simulate`.

---

## Production Deployment (2 GB Indian-Region VM)

1. Provision an Ubuntu 22.04/24.04 VM (2 GB RAM) in **Mumbai or Hyderabad** for low remote p99 latency.
2. Point a DNS `A` record to the VM IP and open ports `80` and `443`.
3. Clone the repo, create `.env` with strong non-placeholder secrets and `SITE_ADDRESS=krikbuzz.yourdomain.com`.
4. Run `npm ci && npm run build -w @krikbuzz/shared && npm run build -w @krikbuzz/web`, `docker compose up --build -d` (verify migration logs on startup; run `0001`/`0002` via `psql` if upgrading an existing database and clear any stale `demo:manual_paused` Redis key), then seed once with `docker compose exec app-1 node apps/server/dist/db/seed.js`.
5. Share demo admin credentials out of band only — never commit `.env` or hardcode passwords.

---

## API & WebSocket Contract

| Endpoint / Socket | Auth | Behavior |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `200 { "status": "ok" }` + `X-Instance-Id` header |
| `POST /api/auth/signup` | Public | `201 { token, user }` (forces `'fan'`, `409` duplicate email, IP limit `100 / 15 min` after Zod validation) |
| `POST /api/auth/login` | Public | `200 { token, user }` (async `scrypt` + `timingSafeEqual`, `24h` JWT, rate-limited) |
| `GET /api/demo/status` | Public | `{ running, manualPaused, idlePaused, activeClients }` |
| `POST /api/demo/{toggle,pause,resume}` | Admin | `401` unauth, `403` fan/demoted admin, `200` admin; updates Redis-backed pause flag |
| `GET /api/matches` | Public | Active matches (`demo`, `sandbox`) with live summary |
| `GET /api/matches/:id` | Public | Full snapshot (`match`, `cycle`, `lastSeq`, `scorecard`, full `recentBalls`, `openWindow`, summaries, squads/bench, `commentaryTranslations`); `404` unknown |
| `GET /api/matches/:id/balls?since=&limit=` | Public | Paged deliveries strictly after `since` ASC (`limit` default `1000`, max `5000`, `hasMore`); `404` unknown |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Raw RFC 6455 JSON frames; closes `1008` for unknown `matchId`; `hello` → paged replay (up to `5,000` balls) or `match_reset`-only → sync ring handoff → live |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (strict next open over only, `.for('share')` lock, `409` non-open/dup) |
| `GET /api/matches/:id/predictions/me` | Bearer | Current user's predictions & awarded points |
| `GET /api/matches/:id/leaderboard` | Public/Opt | Cumulative points (10s cached, invalidated on settlement); `404` unknown `matchId` |
| `GET /api/matches/:id/chat` | Public | Recent 50 chat messages; `404` unknown `matchId` |
| `POST /api/matches/:id/chat` | Bearer | Atomic Lua 5/10s RL (`429` + `Retry-After`), hardened EN/HI/TE mod + isolated Gemini (`422`); `404` unknown |
| `POST /api/matches/:id/ask` | Public | Deterministic EN/HI/TE router → Redis `intentCache` → structured Gemini intent classifier (`parsedIntentSchema`); never writes free-text stats |
| `GET /api/matches/:id/summaries` | Public | Current-cycle innings summaries; `404` unknown `matchId` |
| `POST /api/matches/:id/simulate` | Admin | `401` unauth, `403` fan, `400` invalid merged ball/roster/free-hit, `201` admin |
| `GET /api/push/vapid-public-key` | Public | `{ enabled, publicKey }` |
| `GET /api/push/status?matchId=&endpoint=` | Bearer | `{ subscribed, matchId }` scoped to `(userId, matchId)` (optional `endpoint` filter) |
| `POST / DELETE /api/push/subscribe` | Bearer | SSRF-allowlisted HTTPS endpoint upsert (+ instant test push) / remove; `404` unknown `matchId` on `POST` |

- **Ask-the-Match structured intents (`ASK_INTENTS`, 18):** `top_scorer`, `best_bowler`, `score`, `run_rate`, `required_rate`, `target`, `batter_stats`, `bowler_stats`, `last_over`, `last_wicket`, `extras`, `sixes_count`, `fours_count`, `who_got_out`, `current_batters`, `partnership`, `over_runs`, `unknown`. **Deterministic extras (3):** `win_probability`, `balls_left`, `wickets_lost`.

### Strict WebSocket Sequence Invariant
Only `type: "ball"` carries a top-level `seq` field (strictly monotonic across cycles, never resets). `enforceWsFrameInvariant()` strips stray top-level `seq` from all non-ball frames:
- `ball`: **`seq`**
- `commentary_update`: `ballSeq`
- `hello`, `match_reset`: `lastSeq`
- `chat`, `leaderboard_update`, `innings_summary`, `prediction_window`: *(none)*

---

## Verification, Load Tests & Chaos Logs

### Automated Checks
- `npm run typecheck` — **0 errors** (`@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web`)
- `npm test` — **114 passed, 1 skipped** (0 failed) across all 3 workspaces:
  - `@krikbuzz/shared`: **22/22** (3 files: `cricket`, `analytics`, `commentary`)
  - `@krikbuzz/server`: **80 passed / 1 skipped** (20 files; `pgConcurrency.test.ts` skips gracefully when no local PostgreSQL is reachable and runs real `FOR SHARE` vs `FOR UPDATE` locking in CI and when `DATABASE_URL` is live)
  - `@krikbuzz/web`: **12/12** (5 files: `voiceQuery`, `useLiveDocumentTitle`, `batch6`, `authModal`, `useMatchSocket`)
- `npm run build` — **Clean production build** including PWA `dist/sw.js` (`injectManifest`), `dist/manifest.webmanifest`, and generated PNG icons (`icon-192.png`, `icon-512.png`, `badge-96.png`).

### WebSocket Load Tests *(Baseline Runs — pre-hardening snapshot)*

| Test Run | Connected | Instance Split | Frames | Gaps / Dups / Errors | DB→WS Latency (p50 / p95 / p99) | Fan-Out Spread (p50 / p95 / p99) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Baseline Remote 50 clients (`wss://`, replay `since=0`, 20s)** | 50 / 50 | balanced | 26,912 | 0 / 0 / 0 | *(includes historical replay)* | — |
| **Baseline Remote 50 clients (`wss://`, live `since=1256`, 20s)** | 50 / 50 | balanced | 350 | 0 / 0 / 0 | **191 / 279 / 313 ms** | **17 / 136 / 170 ms** |
| **Baseline Local 50 clients (full replay `since=0`)** | 50 / 50 | balanced | 16,250 | 0 / 0 / 0 | *(includes historical replay)* | — |
| **Baseline Local 50 clients (live `since=334`)** | 50 / 50 | `app-1`: 25, `app-2`: 25 | 300 | 0 / 0 / 0 | **38 / 66 / 67 ms** | **6 / 14 / 25 ms** |
| **Baseline Local 500 clients (live `since=349`)** | 500 / 500 | `app-1`: 250, `app-2`: 250 | 3,500 | 0 / 0 / 0 | **73 / 1653 / 2102 ms** | **27 / 794 / 1243 ms** |

*(These metrics are baseline runs recorded prior to the latest hardening pass; rerun `loadTest.ts` after deploying.)*

```bash
WS_URL=wss://your-domain/ws MATCH_ID=demo CLIENTS=50 DURATION_MS=15000 \
  npx tsx apps/server/scripts/loadTest.ts
```

### Chaos & Failover Logs *(Baseline)*
- **Active Leader Kill (`docker compose stop app-2`):** client reconnected to `app-1` in `500ms`; takeover in **`1702ms`** (`seq=467..479`, `gaps=0`, `duplicates=0`, `monotonic=true`).
- **Standby Kill (`docker compose stop app-1`):** client stayed on `app-2` with `0` reconnects, `0` gaps, `0` duplicates.
- **Redis Restart (`docker compose restart redis`):** `seq=497..503` delivered continuously with `gaps=0`, `duplicates=0`.

---

## Key Design Notes & FAQ
## AI Usage Log

- **Coding & Review:** Used AI coding assistants (Antigravity / Gemini) for scaffolding boilerplate, refactoring, unit-test generation, edge-case hardening, and documentation audits. All code was reviewed, built (`npm run typecheck` / `npm run build`), tested (`114 passed, 1 skipped`), and deployed by me.
- **Runtime AI in the App:** Gemini Flash-Lite fallback chain (`gemini-3.5-flash-lite` primary) is used strictly for structured Ask-the-Match intent classification (no free-text stat generation), async multi-language (`EN`/`HI`/`TE`) commentary, Tier-2 chat moderation, and innings summary phrasing with `verifyGeneratedNumbers()` validation.

---

## Design Deep Dive & Scaling Notes

1. **How does a reconnecting fan get missed balls?** (`apps/server/src/ws/hub.ts`)
   Every ball receives a durable monotonic `seq` in PostgreSQL before broadcast. On reconnect with `?since=lastSeq`, the hub checks `matchExists()`, sends `hello`, pages older history from PostgreSQL up to `WS_MAX_REPLAY_GAP = 5,000` (100 rows/page with `bufferedAmount` backpressure), then in **one synchronous Node turn** flushes remaining balls from the 1,000-ball memory ring and joins the live room. Gaps exceeding `5,000` send **only** `match_reset` so the client resyncs cleanly via HTTP snapshot.
2. **How do you stop the AI from inventing stats?** (`apps/server/src/modules/ai/ask.ts`, `grounding.ts`)
   Ask AI handles out-of-scope/historical refusals, scopes (innings/over/team), unknown-player guards, match-wide batter stats, win probability, balls left, and EN/HI/TE voice queries deterministically first. Unmatched questions call Gemini **strictly** for structured `{ intent, player, over }` JSON validated via `parsedIntentSchema` (never caching `unknown`); Ask never writes free-text stats, though intent classification can misroute an ambiguous question. For AI commentary and innings summaries, `verifyGeneratedNumbers()` validates every numeric token against the verified facts allowlist and discards hallucinated outputs back to deterministic templates.
3. **What breaks first at 100,000 concurrent fans?**
   (1) Chat fan-out (50 msgs/s × 100k = 5M frames/s → fix with 500 ms batching/rooms), (2) socket/egress bandwidth (~40 MB/ball → many WS hubs behind L4 LB + raised `ulimit`), (3) reconnect storms (ring replay + jittered backoff + PgBouncer), (4) prediction write bursts (batched queue preserving DB `UNIQUE`), and (5) LLM quotas (intent/commentary caching + local toxicity classifier).
