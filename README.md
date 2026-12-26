# Krikbuzz Live

**Live Demo:** https://krikbuzz-sushreeth.duckdns.org  
*(HTTPS/WSS single-origin via Caddy on an Indian-region VM — 50-client remote WSS p99: **313 ms**, 0 gaps / 0 dups)*

Real-time rapid T5 cricket streaming center built as a **stateful, fault-tolerant streaming system first** and an AI application second. Single TypeScript monorepo (`packages/shared`, `apps/server`, `apps/web`) deployed as **5 Docker containers from 1 app image** behind Caddy with PostgreSQL advisory-lock leader failover, Redis Pub/Sub fan-out, and deterministic zero-hallucination AI.

---

## Architecture

```mermaid
flowchart TD
    Client["Mobile-First React PWA\n(Full-Balls localStorage Snapshot · Single SW [Workbox + Push] · Voice Ask en-IN/hi-IN/te-IN)"]
    Caddy["Caddy Reverse Proxy\n(Single-Origin Auto-TLS · Static /dist · least_conn · /api/health)"]
    App1["app-1 (Leader / Standby)\n(Express + native ws + 1000-Ball Ring + Gap Filler)\nHolds PG Advisory Lock → Always-Live 2.5s Demo Loop"]
    App2["app-2 (Standby / Leader)\n(Same Docker Image + 1000-Ball Ring + Gap Filler)\nAuto-takes lock in <3s if leader stops"]
    Redis[("Redis 7\n• Pub/Sub: match:{id}:events\n• Lua RL: 5 msgs / 10s (TIME + unique members)\n• Ask Intent Cache (24h TTL) & Demo Pause Flag")]
    PG[("PostgreSQL 16 (8 Tables)\n• Source of Truth + ACID monotonic seq\n• Dedicated pg.Client Advisory Lock\n• FOR SHARE / FOR UPDATE Prediction Locking")]
    Ext["External Services\n• Gemini Flash-Lite Fallback Chain (thinking_level: MINIMAL)\n• W3C VAPID Web Push"]

    Client <-->|Single-Origin HTTP(S) / WS(S)| Caddy
    Caddy <-->|least_conn| App1
    Caddy <-->|least_conn| App2
    App1 <-->|redisPub + redisSub| Redis
    App2 <-->|redisPub + redisSub| Redis
    App1 <--> PG
    App2 <--> PG
    App1 -.->|Commentary / Intent / Mod / Push| Ext
    App2 -.->|Commentary / Intent / Mod / Push| Ext
```

### Core Engineering Guarantees
- **Single-image dual-instance HA & always-live demo (G1):** Both `app-1` and `app-2` run the exact same image. Each opens one **dedicated, non-pooled `pg.Client`** (`apps/server/src/db/advisoryLock.ts`) attempting `pg_try_advisory_lock`. The demo simulator **defaults to always-live on fresh boot** and never pauses ball delivery when the leader has 0 local WebSocket clients (so viewers connected to the standby instance always receive live balls). The local client count check applies **strictly** to optional background AI commentary upgrades to save LLM quota. Admin Pause/Resume controls are synced across instances via Redis (`demo:manual_paused`) and locked down to authenticated `admin` users (`401`/`403` otherwise; hidden from guests and fans).
- **Zero-gap, idempotent WebSocket streaming:** Native RFC 6455 `ws` server (never Socket.IO) with a per-hub **1,000-ball memory ring** warmed from PostgreSQL on boot, per-match promise queue with DB gap-filling (`seq > lastSeq + 1`), 4s DB reconciliation check, 100-ball paged DB replay (awaiting `ws.send` callbacks), synchronous single-tick ring-to-live handoff, 30s `ping`/`pong`, and a **1 MB** `bufferedAmount` cutoff applied to live fan-out only. Connections for nonexistent `matchId`s are rejected with close code `1008` before creating hub state or polling loops. Huge `since=0` gaps beyond the bounded ring window (`Math.max(ringSize, WS_RING_SIZE)`) emit `match_reset` so clients resync via the HTTP snapshot.
- **Atomic concurrency & security:**
  - Async Node `crypto.scrypt` password hashing (per-user salt + `timingSafeEqual`), pinned `HS256` JWTs, production boot refusal when `JWT_SECRET` is missing or equals the dev fallback secret, hardcoded `role = 'fan'` on signup, and server-side `requireAdmin` RBAC on `/simulate` and mutating `/api/demo/*` routes.
  - `app.set("trust proxy", 1)` so rate limiters behind Caddy read the real client IP, plus IP-based signup rate limiting (`10 / 15 min`, returning `429` + `Retry-After`).
  - Transactional `.for('update')` ball writer vs `.for('share')` prediction writer, strict **next-open-over** prediction locking (`reqInnings === openInnings && reqOver === openOver`), and single set-based SQL `UPDATE ... CASE` settlement so settling many predictions never stalls the ball transaction.
  - Cross-field validation in `simulateBallOverrideSchema` rejecting invalid extra + bat-run / dismissal combinations (`wide`+bat runs, `wide`+`bowled`/`lbw`/`caught`/`hit_wicket`, `noball`+`bowled`/`lbw`/`caught`/`stumped`, `bye`/`legbye`+bat runs/illegal dismissals). No-ball commentary templates do not promise a free hit.
  - Atomic Redis Lua sliding-window chat rate limiter (`5 msgs / 10s`), returning `429` with `Retry-After`, plus `404` (never `500`) on unknown `matchId` for match and chat endpoints.
- **Zero-hallucination AI & moderation:**
  - Non-blocking fire-and-forget commentary with SHA-256 `commentary_cache` (never `await`ed on the ball path).
  - **Structured Intent "Ask the Match":** Layer 1 deterministic regex matcher handles common live cricket queries with zero LLM cost (including per-player `4s`/`6s` and two-innings `top_scorer`). Layer 2 calls Gemini **strictly** for structured JSON intent classification returning `{ intent, player, over }` validated through `parsedIntentSchema` (supporting **English, Hindi, and Telugu** queries) and cached in Redis (`intentCache`, 24h TTL). The LLM **never** writes raw match stats or free-text answers — every number comes deterministically from the scoring engine.
  - **2-Tier Chat Moderation:** Tier 1 normalizes zero-width characters, exaggerated repeats, obfuscated spacing (`chu tiya`, `f u c k`), leetspeak (`m@darchod`, `@/$/0/1/3/5/!`), and Devanagari abuse terms while avoiding false positives on benign English shorthand (e.g., `"bc"`). Tier 2 runs a 1.5s Gemini safety check with `skipCooldownOnTimeout: true` so moderation timeouts never poison the shared Gemini cooldown. Safety blocks return HTTP `422`.
  - **Dynamic Innings Summaries (G2):** Generated asynchronously with the real `teamA`/`teamB` names and actual 2nd-innings `target`, persisted idempotently per `(matchId, cycle, innings)`.
- **Single-Call Multi-Language Commentary (`EN / HI / TE`):** Key deliveries (`4`, `6`, `W`) request `{"en","hi","te"}` in **one** Gemini JSON call (zero extra LLM calls per ball) using localized player names, streamed additively via `commentaryTranslations` on `commentary_update` with zero-cost deterministic Devanagari/Telugu fallback templates in `packages/shared/src/commentary.ts`.
- **Multi-Model Fallback Chain:** All AI calls share an ordered 8-model fallback chain (`gemini-3.5-flash-lite` → `3.1-flash-lite` → `3.6-flash` → `3.8-flash-lite` → `3.8-flash` → `4-hydrogen` → `2.0-flash` → `2.5-flash`) with strict per-call timeouts and in-memory cooldowns (60s transient `429`/`503`/timeout, 15m daily quota/`404`).
- **3 Bonus Features:**
  1. **Offline PWA:** `vite-plugin-pwa` (`injectManifest`) single Service Worker (`apps/web/src/sw.ts`) combining Workbox app-shell precaching (never caching `/api/health` or `/ws`) and W3C push handlers + throttled `localStorage` snapshot persisting the **full hydrated `balls` array** so offline scorecards match live totals + offline banner + SW update prompt.
  2. **Wicket Web Push:** W3C VAPID push dispatched whenever a wicket is recorded (including admin-bowled wickets on standby instances), with per-ball deduplication (`matchId:seq`) and a short **5-second** guard (so multiple wickets in a 5-over demo all notify without duplicates), shared notification `tag`, instant test push on subscribe, automatic `404`/`410` endpoint cleanup, and reload state restore via `registration.pushManager.getSubscription()`.
  3. **Voice "Ask the Match" & Read-Aloud:** Browser Web Speech API (`SpeechRecognition || webkitSpeechRecognition`) auto-mapped to the active commentary language (`en-IN` / `hi-IN` / `te-IN`), streaming interim transcript live, auto-submitting on final result, and handling `not-allowed`/`no-speech` cleanly. Includes optional `window.speechSynthesis` answer read-aloud toggle.

---

## Monorepo Layout

```text
packages/shared/   Pure cricket rules, analytics, commentary templates, Zod schemas & WS invariants
apps/server/       Express REST API, native ws hub, Drizzle schema, auth, simulator, AI & push
apps/web/          Mobile-first React + Vite + Tailwind v4 PWA
Caddyfile          Single-origin reverse proxy (least_conn, /api/health, persistent TLS volumes)
docker-compose.yml 5-container stack (caddy, app-1, app-2, postgres:16-alpine, redis:7-alpine)
```

---

## Local Quickstart (Docker Compose)

1. **Create `.env`** from `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Fill in strong values for `POSTGRES_PASSWORD` (alphanumeric recommended, update in both `POSTGRES_PASSWORD` and `DATABASE_URL`), `JWT_SECRET` *(mandatory non-default secret when `NODE_ENV=production`)*, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. Optionally add `GEMINI_API_KEY` and VAPID keys (`npx web-push generate-vapid-keys`). Keep `SITE_ADDRESS=:80` for local HTTP.

2. **Build the web PWA bundle & start all 5 containers:**
   ```bash
   npm run build -w @krikbuzz/web
   docker compose up --build -d
   ```

3. **Run SQL migration & seed manually** *(these are separate CLI steps and do not run automatically on container start)*:
   ```bash
   # Linux / macOS
   docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < apps/server/drizzle/0000_young_metal_master.sql

   # Windows PowerShell
   Get-Content -Raw apps/server/drizzle/0000_young_metal_master.sql | docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

   # Seed demo, sandbox, and env-configured admin user
   docker compose exec app-1 node apps/server/dist/db/seed.js
   ```

4. **Open:** `http://localhost` (single origin via Caddy on port `80`). The demo match begins live immediately on fresh boot; signed-in `admin` users can toggle Pause/Resume from the Admin controls in the Live tab sidebar.

For local development without Docker: `npm run dev` (Vite on `:5173` proxying `/api` and `/ws` to Express on `:4000`).

---

## Production Deployment (2 GB Indian-Region VM)

1. Provision an Ubuntu 22.04/24.04 VM (2 GB RAM) in **Mumbai or Hyderabad** for low remote p99 latency.
2. Point a DNS `A` record to the VM IP and open ports `80` and `443`.
3. Clone the repo, create `.env` with fresh secrets (`JWT_SECRET` must be strong and non-default) and `SITE_ADDRESS=krikbuzz.yourdomain.com`.
4. Run `npm ci && npm run build -w @krikbuzz/web`, `docker compose up --build -d`, apply the SQL migration manually, and run `seed.js`.
5. Keep demo admin credentials in your submission notes only — never commit `.env` or hardcode passwords.

---

## API & WebSocket Contract

| Endpoint / Socket | Auth | Behavior |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `200 { "status": "ok" }` + `X-Instance-Id` header |
| `POST /api/auth/signup` | Public | `201 { token, user }` (lowercases email, ignores client `role`, forces `'fan'`, IP rate-limited `10 / 15 min`) |
| `POST /api/auth/login` | Public | `200 { token, user }` (async `scrypt` + `timingSafeEqual`, rate-limited) |
| `GET /api/demo/status` | Public | `{ running, manualPaused, idlePaused, activeClients }` |
| `POST /api/demo/{toggle,pause,resume}` | Admin | `401` unauth, `403` fan, `200` admin; updates Redis-backed pause flag |
| `GET /api/matches` | Public | Active matches (`demo`, `sandbox`) with live summary |
| `GET /api/matches/:id` | Public | Full snapshot (`match`, `cycle`, `lastSeq`, `scorecard`, full `recentBalls`, `openWindow`, summaries, squads/bench); `404` unknown |
| `GET /api/matches/:id/balls?since=` | Public | Paged deliveries strictly after `since` ASC (`limit` default `1000`, max `5000`); `404` unknown |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Raw RFC 6455 JSON frames; closes `1008` for unknown `matchId`; `hello` → bounded replay / `match_reset` → sync ring handoff → live |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (strict next open over only, `.for('share')` lock, `409` non-open/dup) |
| `GET /api/matches/:id/predictions/me` | Bearer | Current user's predictions & awarded points |
| `GET /api/matches/:id/leaderboard` | Public/Opt | Cumulative points across all cycles (top 50 + viewer rank) |
| `GET /api/matches/:id/chat` | Public | Recent 50 chat messages; `404` unknown `matchId` |
| `POST /api/matches/:id/chat` | Bearer | Atomic Lua 5/10s RL (`429` + `Retry-After`), hardened EN/Hinglish/Devanagari + isolated Gemini mod (`422`); `404` unknown `matchId` |
| `POST /api/matches/:id/ask` | Public | Deterministic regex → Redis `intentCache` → structured Gemini intent classifier (`parsedIntentSchema`); never emits ungrounded LLM stats |
| `GET /api/matches/:id/summaries` | Public | Current-cycle innings summaries |
| `POST /api/matches/:id/simulate` | Admin | `401` unauth, `403` fan, `400` invalid extra/dismissal combo, `201` admin; shares transactional `bowlNextDelivery()` |
| `GET /api/push/vapid-public-key` | Public | `{ enabled, publicKey }` |
| `POST / DELETE /api/push/subscribe` | Bearer | Upsert (+ instant test push) / remove W3C push subscription |

### Strict WebSocket Sequence Invariant
Only `type: "ball"` carries a top-level `seq` field (strictly monotonic across cycles, never resets). `enforceWsFrameInvariant()` strips stray top-level `seq` from all non-ball frames:
- `ball`: **`seq`**
- `commentary_update`: `ballSeq`
- `hello`, `match_reset`: `lastSeq`
- `chat`, `leaderboard_update`, `innings_summary`, `prediction_window`: *(none)*

### Documented Spec Defaults
- **Over indexing:** 1-based `over` in `POST /predictions`; accepted strictly for the single next open over (`openInnings`, `openOver`).
- **Bucket scoring:** `0-5` (0), `6-10` (1), `11+` (2). Exact = **10 pts**, adjacent either side = **3 pts**, opposite = **0 pts**.
- **Early innings end:** Score partial overs normally and mark any unstarted over predictions `is_void = true` via set-based SQL updates.
- **Cricket rules:** Legal deliveries exclude `wide`/`noball`; wides excluded from balls faced; byes/leg-byes excluded from bowler runs conceded; run-outs excluded from bowler wickets; `player_out` accurately tracks non-striker run-outs.

---

## Verification, Load Tests & Chaos Logs

### Automated Checks
- `npm run typecheck` — **0 errors** (`@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web`)
- `npm test` — **67 passed / 67** across all 3 workspaces:
  - `@krikbuzz/shared`: **22/22** (3 files: `cricket`, `analytics`, `commentary`)
  - `@krikbuzz/server`: **37/37** (11 files: `health`, `auth`, `demo`, `wsHub`, `predictions`, `chat`, `ai`, `gemini`, `push`, `batch1`, `batch2`)
  - `@krikbuzz/web`: **8/8** (2 files: `voiceQuery`, `useLiveDocumentTitle`)
- `npm run build` — **Clean production build** including PWA `dist/sw.js` (`injectManifest`, 8 precached entries / `360.71 KiB`) and `dist/manifest.webmanifest`

### Live E2E API Smoke Test (`http://localhost`, 5 Containers)
- `GET /` → `200`, `GET /api/health` → `200` rotating across **`app-1, app-2`**
- `POST /api/auth/signup` with `role: "admin"` → `201` with `user.role === "fan"`
- `20` parallel identical `POST /api/matches/sandbox/predictions` → **`1 × 201, 19 × 409`**
- `POST /api/matches/demo/predictions` for started/non-open over → **`409`**
- `POST /api/matches/demo/chat` EN + Hinglish/Devanagari abuse → **`422`**
- `10` parallel `POST /api/matches/demo/chat` (atomic Redis Lua RL) → **`5 × 201, 5 × 429`** with `Retry-After`
- `POST /api/matches/sandbox/simulate` RBAC → **`unauth=401, fan=403, admin=201`**

### WebSocket Load Tests (Caddy `least_conn` → `app-1` + `app-2`)

| Test Run | Connected | Instance Split | Frames | Gaps / Dups / Errors | DB→WS Latency (p50 / p95 / p99) | Fan-Out Spread (p50 / p95 / p99) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Remote 50 clients (`wss://`, replay `since=0`, 20s)** | 50 / 50 | balanced | 26,912 | 0 / 0 / 0 | *(includes historical replay)* | — |
| **Remote 50 clients (`wss://`, live `since=1256`, 20s)** | 50 / 50 | balanced | 350 | 0 / 0 / 0 | **191 / 279 / 313 ms** | **17 / 136 / 170 ms** |
| **Local 50 clients (full replay `since=0`)** | 50 / 50 | balanced | 16,250 | 0 / 0 / 0 | *(includes historical replay)* | — |
| **Local 50 clients (live `since=334`)** | 50 / 50 | `app-1`: 25, `app-2`: 25 | 300 | 0 / 0 / 0 | **38 / 66 / 67 ms** | **6 / 14 / 25 ms** |
| **Local 500 clients (live `since=349`)** | 500 / 500 | `app-1`: 250, `app-2`: 250 | 3,500 | 0 / 0 / 0 | **73 / 1653 / 2102 ms** | **27 / 794 / 1243 ms** |

*(Remote tests were executed over the public internet from a local Windows PC against `wss://krikbuzz-sushreeth.duckdns.org/ws`, hitting **313 ms** p99 — well below the 1,000 ms gate.)*

Run the built-in load script against any deployment:
```bash
WS_URL=wss://your-domain/ws MATCH_ID=demo CLIENTS=50 DURATION_MS=15000 \
  npx tsx apps/server/scripts/loadTest.ts
```

### Chaos & Failover Logs

**1. Active Leader Kill (`docker compose stop app-2` mid-stream):**
```text
[0.01s] HELLO from app-2 (server lastSeq=466, client since=466)
[0.91s] BALL seq=467 (via app-2)
[3.41s] BALL seq=468 (via app-2)
[5.91s] BALL seq=469 (via app-2)
[6.02s] >>> KILLING ACTIVE INSTANCE: docker compose stop app-2
[6.48s] >>> app-2 STOPPED at seq=469
[6.48s] WS CLOSED -> reconnecting in 500ms with since=469 (#1)
[7.00s] HELLO from app-1 (server lastSeq=469, client since=469)
[8.18s] FIRST BALL AFTER KILL: seq=470 (via app-1, takeover=1702ms)
[10.68s..30.68s] BALL seq=471..479 (via app-1, exact 2.50s cadence)
SUMMARY: balls=13 (467..479) · takeover=1702ms · monotonic=true · gaps=0 · duplicates=0 · reconnects=1
```

**2. Standby Kill (`docker compose stop app-1` mid-stream):**
- Connected client stayed on `app-2` with `0` reconnects, `0` gaps, `0` duplicates (`seq=386..398`).

**3. Redis Restart (`docker compose restart redis` mid-stream):**
```text
[0.04s] HELLO from app-1 lastSeq=496
[1.69s] BALL seq=497
[4.01s] >>> RESTARTING REDIS: docker compose restart redis
[5.36s] BALL seq=498
[6.70s..16.69s] BALL seq=499..503
SUMMARY: balls=7 (497..503) · monotonic=true · gaps=0 · duplicates=0
```

---

## Walkthrough Reference Notes

1. **How does a reconnecting fan get missed balls?** (`apps/server/src/ws/hub.ts`)
   Every ball receives a durable monotonic `seq` in PostgreSQL before broadcast. On reconnect with `?since=lastSeq`, the hub verifies `matchExists()`, sends `hello`, pages older history from PostgreSQL (100 rows/page, awaiting each `ws.send` callback without the live 1 MB cutoff), then in **one synchronous Node turn** flushes remaining balls from the 1,000-ball memory ring and adds the socket to the live room. Gaps exceeding the bounded ring window (`Math.max(ringSize, WS_RING_SIZE)`) emit `match_reset` so the client resyncs via HTTP snapshot. Per-match promise queue + DB gap-fill + 4s DB reconciliation heal any dropped Pub/Sub frames; client reducer ignores `seq <= lastSeq`.
2. **How do you stop the AI from inventing stats?** (`apps/server/src/modules/ai/ask.ts`)
   Gemini is used **strictly** for structured intent classification — **never** for generating free-text answers or statistics:
   - **Layer 1 (Deterministic Regex Router):** Handles common live cricket queries (score, top scorer across both innings, best bowler, run rate, required rate, extras, per-player or team fours/sixes, last over, last wicket, partnerships, etc.) instantly with zero LLM cost. Out-of-scope questions (career records, weather, prompt injection) are refused immediately.
   - **Layer 2 (Structured Gemini JSON Intent Classifier + Cache):** Unmatched English, Hindi, or Telugu questions check Redis `intentCache` (`ask:intent:{hash}`, 24h TTL) first, then call Gemini `generateJson()` returning strictly `{ intent, player, over }` validated through `parsedIntentSchema`. Valid intents are cached and answered purely by deterministic templates computed from PostgreSQL ball rows; invalid or unmapped queries return a polite out-of-scope refusal listing supported topics.
3. **What breaks first at 100,000 concurrent fans?**
   On our local host benchmark, 500 concurrent clients already push single-host fan-out p99 to ~2.1 s (zero drops). At 100k fans the ordered cascade is: (1) chat fan-out (50 msgs/s × 100k = 5M frames/s → fix with 500 ms batching/rooms), (2) socket/egress bandwidth (~40 MB/ball → many WS hubs behind L4 LB + raised `ulimit`), (3) reconnect storms (ring replay + jittered backoff + PgBouncer), (4) prediction write bursts (batched queue preserving DB `UNIQUE`), and (5) LLM quotas (intent caching + local toxicity classifier).
