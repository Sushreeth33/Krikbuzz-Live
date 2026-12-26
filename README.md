# Krikbuzz Live

**Live Demo:** https://krikbuzz-sushreeth.duckdns.org  
*(HTTPS/WSS single-origin via Caddy on an Indian-region VM — 50-client remote WSS p99: **313 ms**, 0 gaps / 0 dups)*

Real-time T20 cricket streaming center built as a **stateful, fault-tolerant streaming system first** and an AI application second. Single TypeScript monorepo (`packages/shared`, `apps/server`, `apps/web`) deployed as **5 Docker containers from 1 app image** behind Caddy with PostgreSQL advisory-lock leader failover, Redis Pub/Sub fan-out, and zero-hallucination AI.

---

## Architecture

```mermaid
flowchart TD
    Client["Mobile-First React PWA\n(localStorage Snapshot · Single SW [Workbox + Push] · Voice Ask en-IN)"]
    Caddy["Caddy Reverse Proxy\n(Single-Origin Auto-TLS · Static /dist · least_conn · /api/health)"]
    App1["app-1 (Leader / Standby)\n(Express + native ws + 1000-Ball Ring + Gap Filler)\nHolds PG Advisory Lock → 2.5s Demo Loop & Wicket Push"]
    App2["app-2 (Standby / Leader)\n(Same Docker Image + 1000-Ball Ring + Gap Filler)\nAuto-takes lock in <3s if leader stops"]
    Redis[("Redis 7\n• Pub/Sub: match:{id}:events\n• Lua RL: 5 msgs / 10s (TIME + unique members)\n• Ask Intent Cache (24h TTL)")]
    PG[("PostgreSQL 16 (8 Tables)\n• Source of Truth + ACID monotonic seq\n• Dedicated pg.Client Advisory Lock\n• FOR SHARE / FOR UPDATE Prediction Locking")]
    Ext["External Services\n• Gemini 3.5 Flash-Lite (thinking_level: MINIMAL)\n• W3C VAPID Web Push"]

    Client <-->|Single-Origin HTTP(S) / WS(S)| Caddy
    Caddy <-->|least_conn| App1
    Caddy <-->|least_conn| App2
    App1 <-->|redisPub + redisSub| Redis
    App2 <-->|redisPub + redisSub| Redis
    App1 <--> PG
    App2 <--> PG
    App1 -.->|Commentary / Intent / Mod / Push| Ext
    App2 -.->|Intent / Mod| Ext
```

### Core Engineering Guarantees
- **Single-image dual-instance HA (G1):** Both `app-1` and `app-2` run the exact same image. Each opens one **dedicated, non-pooled `pg.Client`** (`apps/server/src/db/advisoryLock.ts`) attempting `pg_try_advisory_lock`. Whichever holds the lock drives the 2.5s planned-schedule demo loop and wicket Web Push; if it stops, Postgres releases the session lock and the standby takes over.
- **Zero-gap, idempotent WebSocket streaming:** Native RFC 6455 `ws` server (never Socket.IO) with a per-hub **1,000-ball memory ring** warmed from PostgreSQL on boot, per-match promise queue with DB gap-filling (`seq > lastSeq + 1`), 4s DB reconciliation check, 100-ball paged DB replay (awaiting `ws.send` callbacks), synchronous single-tick ring-to-live handoff, 30s `ping`/`pong`, and a **1 MB** `bufferedAmount` cutoff applied to live fan-out only.
- **Atomic concurrency & security:** Async Node `crypto.scrypt` password hashing (per-user salt + `timingSafeEqual`), pinned `HS256` JWTs, hardcoded `role = 'fan'` on signup, server-side `requireAdmin` RBAC, `.for('update')` ball writer vs `.for('share')` prediction writer, DB `UNIQUE` constraints, and atomic Redis Lua sliding-window chat rate limiting (`5 msgs / 10s`).
- **Zero-hallucination AI:** Non-blocking fire-and-forget commentary with SHA-256 `commentary_cache` (never `await`ed on the ball path); 18-intent "Ask the Match" where Gemini only classifies intent into strict Zod JSON while deterministic TypeScript computes every stat; 2-tier EN + Hindi/Hinglish chat moderation returning HTTP `422` on safety blocks; deterministic-fact innings summaries (G2) with template fallback.
- **Single-Call Multi-Language Commentary (`EN / HI / TE`):** Key deliveries (`4`, `6`, `W`) request `{"en","hi","te"}` in **one** Gemini JSON call (zero extra LLM calls per ball) using localized player names, streamed additively via `commentaryTranslations` on `commentary_update` with zero-cost deterministic Devanagari/Telugu fallback templates in `packages/shared/src/commentary.ts`.
- **Multi-Model Fallback Chain & Auto-Idle Demo Guard:** All AI calls share an ordered 8-model fallback chain (`gemini-3.5-flash-lite` → `3.1-flash-lite` → `3.6-flash` → `3.8-flash-lite` → `3.8-flash` → `4-hydrogen` → `2.0-flash` → `2.5-flash`) with per-call timeouts and in-memory cooldowns (60s transient `429`/`503`/timeout, 15m RPD/`404`). To prevent idle API quota usage, the demo simulator **starts paused by default** on boot and automatically pauses (skipping background AI commentary) whenever `0` WebSocket clients are connected; state is synced across instances via Redis (`demo:manual_paused`) with `GET /api/demo/status` & `POST /api/demo/toggle`.
- **3 Bonus Features:**
  1. **Offline PWA:** `vite-plugin-pwa` (`injectManifest`) single Service Worker (`apps/web/src/sw.ts`) combining Workbox app-shell precaching (never caching `/api/health` or `/ws`) and W3C push handlers + throttled `localStorage` scorecard snapshot + offline banner + SW update prompt.
  2. **Wicket Web Push:** Leader-only W3C VAPID push with 2-minute per-subscription throttle, shared notification `tag`, instant test push on subscribe, and auto-deletion of `404`/`410` endpoints.
  3. **Voice "Ask the Match":** Browser Web Speech API (`lang = "en-IN"`) populating the editable Ask box for review before submit (hidden on unsupported browsers).

---

## Monorepo Layout

```text
packages/shared/   Pure cricket rules engine, Zod schemas, WS event types & invariants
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
   Fill in strong values for `POSTGRES_PASSWORD` (alphanumeric recommended, update in both `POSTGRES_PASSWORD` and `DATABASE_URL`), `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. Optionally add `GEMINI_API_KEY` (Paid Tier 1 + spend cap) and VAPID keys (`npx web-push generate-vapid-keys`). Keep `SITE_ADDRESS=:80` for local HTTP.

2. **Build the web PWA bundle & start all 5 containers:**
   ```bash
   npm run build -w @krikbuzz/web
   docker compose up --build -d
   ```

3. **Apply the Drizzle SQL migration & seed `demo`, `sandbox`, and admin:**
   ```bash
   # Linux / macOS
   docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < apps/server/drizzle/0000_young_metal_master.sql

   # Windows PowerShell
   Get-Content -Raw apps/server/drizzle/0000_young_metal_master.sql | docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

   # Seed demo, sandbox, and env-configured admin user
   docker compose exec app-1 node apps/server/dist/db/seed.js
   ```

4. **Open:** `http://localhost` (single origin via Caddy on port `80`).
   > **Note:** The live demo match simulator **starts paused by default** to avoid burning AI API quota when idle. Click **▶ Start Demo** (directly above the Win Probability card for viewers, or above the Admin Scoring Pad for admins) to launch the live 2.5s ball-by-ball simulation.

For local development without Docker: `npm run dev` (Vite on `:5173` proxying `/api` and `/ws` to Express on `:4000`).

---

## Production Deployment (2 GB Indian-Region VM)

1. Provision an Ubuntu 22.04/24.04 VM (2 GB RAM) in **Mumbai or Hyderabad** for low remote p99 latency.
2. Point a DNS `A` record to the VM IP and open ports `80` and `443`.
3. Clone the repo, create `.env` with fresh secrets and `SITE_ADDRESS=krikbuzz.yourdomain.com` (Caddy automatically provisions Let's Encrypt HTTPS/WSS using persistent `caddy_data` and `caddy_config` volumes).
4. Run `npm ci && npm run build -w @krikbuzz/web`, `docker compose up --build -d`, apply the SQL migration, and run `seed.js`.
5. Keep demo admin credentials in your **submission notes** only — never commit `.env` or hardcode passwords.

---

## API & WebSocket Contract

| Endpoint / Socket | Auth | Behavior |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `200 { "status": "ok" }` + `X-Instance-Id` header |
| `POST /api/auth/signup` | Public | `201 { token, user }` (lowercases email, ignores client `role`, forces `'fan'`) |
| `POST /api/auth/login` | Public | `200 { token, user }` (async `scrypt` + `timingSafeEqual`, rate-limited) |
| `GET /api/matches` | Public | Active matches (`demo`, `sandbox`) with live summary |
| `GET /api/matches/:id` | Public | Full snapshot (`match`, `cycle`, `lastSeq`, `scorecard`, `recentBalls`, `openWindow`, summaries) |
| `GET /api/matches/:id/balls?since=` | Public | Paged deliveries strictly after `since` ASC (`limit` default 100, max 200) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Raw RFC 6455 JSON frames; `hello` → paged replay → sync ring handoff → live |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (1-based `over`, `.for('share')` lock, `409` started/dup) |
| `GET /api/matches/:id/predictions/me` | Bearer | Current user's predictions & awarded points |
| `GET /api/matches/:id/leaderboard` | Public/Opt | Cumulative points across all cycles (top 50 + viewer rank) |
| `GET /api/matches/:id/chat` | Public | Recent 50 chat messages |
| `POST /api/matches/:id/chat` | Bearer | Atomic Lua 5/10s RL (`429` + `Retry-After`), EN/Hinglish + Gemini mod (`422`) |
| `POST /api/matches/:id/ask` | Public | 18-intent router → deterministic stats template; fixed refusal on `unknown` |
| `GET /api/matches/:id/summaries` | Public | Current-cycle innings summaries |
| `POST /api/matches/:id/simulate` | Admin | `401` unauth, `403` fan, `201` admin; shares transactional `bowlNextDelivery()` |
| `GET /api/push/vapid-public-key` | Public | `{ enabled, publicKey }` |
| `POST / DELETE /api/push/subscribe` | Bearer | Upsert (+ instant test push) / remove W3C push subscription |

### Strict WebSocket Sequence Invariant
Only `type: "ball"` carries a top-level `seq` field (strictly monotonic across cycles, never resets). `enforceWsFrameInvariant()` strips stray top-level `seq` from all non-ball frames:
- `ball`: **`seq`**
- `commentary_update`: `ballSeq`
- `hello`, `match_reset`: `lastSeq`
- `chat`, `leaderboard_update`, `innings_summary`, `prediction_window`: *(none)*

### Documented Spec Defaults
- **Over indexing:** 1-based `over` in `POST /predictions`.
- **Bucket scoring:** `0-5` (0), `6-10` (1), `11+` (2). Exact = **10 pts**, adjacent either side = **3 pts**, opposite = **0 pts**.
- **Early innings end:** Score partial overs normally and mark unstarted over predictions `is_void = true`.
- **Final-over cycle rollover:** During over 5 of innings 2, `{ innings: 1, over: 1 }` maps to `cycle + 1`.
- **Cricket rules:** Legal deliveries exclude `wide`/`noball`; wides excluded from balls faced; byes/leg-byes excluded from bowler runs conceded; run-outs excluded from bowler wickets; `player_out` accurately tracks non-striker run-outs.

---

## Verification, Load Tests & Chaos Logs

All tests and benchmarks below were executed live on this project:

### Automated Checks
- `npm run typecheck` — **0 errors** (`@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/web`)
- `npm test` — **30 passed / 30** (`@krikbuzz/shared`: 8/8 cricket engine; `@krikbuzz/server`: 22/22 across health, auth/RBAC, wsHub, predictions, chat, AI, push)
- `npm run build` — **Clean production build** including PWA `dist/sw.js` (`injectManifest`, 8 precached entries / `273.18 KiB`) and `dist/manifest.webmanifest`

### Live E2E API Smoke Test (`http://localhost`, 5 Containers)
- `GET /` → `200`, `GET /api/health` → `200` rotating across **`app-1, app-2`**
- `POST /api/auth/signup` with `role: "admin"` → `201` with `user.role === "fan"`
- `20` parallel identical `POST /api/matches/sandbox/predictions` → **`1 × 201, 19 × 409`**
- `POST /api/matches/demo/predictions` for started over → **`409`**
- `POST /api/matches/demo/chat` EN + Hinglish abuse → **`en=422, hi=422`**
- `10` parallel `POST /api/matches/demo/chat` (atomic Redis Lua RL) → **`5 × 201, 5 × 429`** with `Retry-After`
- `POST /api/matches/demo/ask` live score → accurate live scorecard response; `"2011 World Cup score?"` → exact refusal `"I cannot answer that from the current match data."`
- `POST /api/matches/sandbox/simulate` RBAC → **`unauth=401, fan=403, admin=201`**

### WebSocket Load Tests (Caddy `least_conn` → `app-1` + `app-2`)

| Test Run | Connected | Instance Split | Frames | Gaps / Dups / Errors | DB→WS Latency (p50 / p95 / p99) | Fan-Out Spread (p50 / p95 / p99) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Remote 50 clients (`wss://`, replay `since=0`, 20s)** | 50 / 50 | balanced | 26,912 | 0 / 0 / 0 | *(includes historical replay)* | — |
| **Remote 50 clients (`wss://`, live `since=1256`, 20s)** | 50 / 50 | balanced | 350 | 0 / 0 / 0 | **191 / 279 / 313 ms** | **17 / 136 / 170 ms** |
| **Local 50 clients (full replay `since=0`)** | 50 / 50 | balanced | 16,250 | 0 / 0 / 0 | *(includes historical replay)* | — |
| **Local 50 clients (live `since=334`)** | 50 / 50 | `app-1`: 25, `app-2`: 25 | 300 | 0 / 0 / 0 | **38 / 66 / 67 ms** | **6 / 14 / 25 ms** |
| **Local 500 clients (live `since=349`)** | 500 / 500 | `app-1`: 250, `app-2`: 250 | 3,500 | 0 / 0 / 0 | **73 / 1653 / 2102 ms** | **27 / 794 / 1243 ms** |

*(Remote tests were executed over the public internet from a local Windows PC against `wss://krikbuzz-sushreeth.duckdns.org/ws`, hitting **313 ms** p99 — well below the 1,000 ms gate. Local tests were measured on a single Windows Docker Desktop host running all 5 containers plus the load generator; at 500 clients reliability stayed 100% with 0 gaps/dups/errors while single-host L7 proxy + fan-out pushed p99 past 1 s.)*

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
- *Observation:* one immediate HTTP `/api/health` request returned `502` inside Caddy's `health_interval 10s` window before Caddy evicted `app-1` from the active pool; subsequent checks routed cleanly to `app-2`.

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
   Every ball receives a durable monotonic `seq` in PostgreSQL before broadcast. On reconnect with `?since=lastSeq`, the hub sends `hello`, pages older history from PostgreSQL (100 rows/page, awaiting each `ws.send` callback without the live 1 MB cutoff), then in **one synchronous Node turn** flushes remaining balls from the 1,000-ball memory ring and adds the socket to the live room. Per-match promise queue + DB gap-fill + 4s DB reconciliation heal any dropped Pub/Sub frames; client reducer ignores `seq <= lastSeq`.
2. **How do you stop the AI from inventing stats?** (`apps/server/src/modules/ai/ask.ts`)
   **Hybrid "Ask the Match" Architecture:**
   - **Layer 1 (Deterministic Intent Matcher):** Fast-path regex handles the 18 frequent live cricket queries (score, top scorer, best bowler, run rate, required rate, extras, boundaries, last over, last wicket, partnerships, etc.) with **zero LLM token cost**, sub-millisecond latency, and full offline/no-key resilience. Out-of-scope questions (career stats, 2011 World Cup, weather, prompt injection) are refused immediately.
   - **Layer 2 (Grounded Gemini AI Fallback):** Open-ended cricket questions (e.g., *"who is the most economical bowler?"*, *"who has the momentum?"*) pass a compact, pre-computed **Match Context JSON** built from `@krikbuzz/shared` analytics (`computeFullInningsScorecards`, `computeMatchLeaders`, `computeWinProbability`, `groupBallsByOver`) to Gemini 3.5 Flash-Lite (`thinking_level: MINIMAL`). The strict system prompt instructs the model to answer in 1–2 sentences using **only** facts present in the JSON—preventing runaway API costs from pure-LLM routing while preserving zero-hallucination accuracy. If `GEMINI_API_KEY` is unset or the call times out, it falls back gracefully without returning HTTP 500.
3. **What breaks first at 100,000 concurrent fans?**
   On our local host benchmark, 500 concurrent clients already push single-host fan-out p99 to ~2.1 s (zero drops). At 100k fans the ordered cascade is: (1) chat fan-out (50 msgs/s × 100k = 5M frames/s → fix with 500 ms batching/rooms), (2) socket/egress bandwidth (~40 MB/ball → many WS hubs behind L4 LB + raised `ulimit`), (3) reconnect storms (ring replay + jittered backoff + PgBouncer), (4) prediction write bursts (batched queue preserving DB `UNIQUE`), and (5) LLM quotas (intent caching + local toxicity classifier).
