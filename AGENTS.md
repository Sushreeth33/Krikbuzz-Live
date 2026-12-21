# Krikbuzz Live — Engineering Rules

## Architecture Invariants
- **Monorepo:** TypeScript workspaces: `packages/shared`, `apps/server`, `apps/web`. Keep shared Zod schemas, WS event types, and pure cricket/scorecard functions in `packages/shared`.
- **Single Server Image:** `apps/server` serves REST, WebSockets, and runs the demo match simulator on whichever instance holds a PostgreSQL session advisory lock. Use a **dedicated, non-pooled `pg.Client`** for the advisory lock (never acquire it on Drizzle's connection pool).
- **WebSockets:** Use native `ws` only (never Socket.IO). Top-level `seq` is allowed **only** on `type: "ball"` frames; use `ballSeq` or `lastSeq` on all other event types.
- **Realtime & Replay:** Each server hub maintains an in-memory 1,000-ball ring per match (warmed from PostgreSQL on boot, patched in-place on `commentary_update`), enforces ordered delivery via a per-match promise queue with DB gap-fill on `seq > lastSeq + 1`, pages older DB replays (~100 balls awaiting send), and hands off from ring to live room synchronously. Live backpressure cutoff is 1 MB (never apply to replays); 30s `ping`/`pong` heartbeat.
- **Database & Auth:** PostgreSQL 16 with Drizzle ORM. Use Node's built-in async `crypto.scrypt` (never `bcryptjs`). Pin JWT algorithm, hardcode `role = 'fan'` on signup, enforce admin RBAC server-side.
- **Simulation & Predictions:** 5 overs/innings, 2.5s tick anchored to planned time, zero pauses, monotonic `seq` across `cycle` increments. End innings on target chased, all out, or overs done; score partial overs; void unstarted overs. Ball writes lock `matches` `FOR UPDATE`; prediction writes read `matches` `FOR SHARE`.
- **Redis:** Two `ioredis` clients per instance (`redisPub`, `redisSub`). Chat rate limit (5 msgs / 10s) uses an atomic Lua script with Redis server `TIME` and unique members (`timestamp:randomId`).
- **AI & Networking:** Call `dns.setDefaultResultOrder('ipv4first')` at server boot. Never `await` LLM calls on the ball broadcast path. Use `gemini-3.5-flash-lite` (`thinking_level: MINIMAL`, never rely on custom `temperature`). "Ask the Match" uses LLM intent classification + deterministic code queries/templates (LLM never writes stats). Moderation safety blocks return HTTP 422.
- **Proxy & PWA:** Caddy reverse proxy (`least_conn`, `/api/health` check, single origin). React + Vite + Tailwind + `vite-plugin-pwa` (`injectManifest`) + `localStorage` offline snapshot.

## Verification & Workflow
- Before finishing any task, run `npm run typecheck` and `npm test` (Vitest) and fix all failures.
- Never silently deviate from `@docs/blueprint.md`—explicitly list any trade-offs in your report.
- End every milestone response with this exact **Milestone Report**:
  1. **Files Created / Modified**
  2. **Contract & Edge-Case Checklist** (done vs. deferred)
  3. **Verification Output** (actual command results for typecheck, tests, and curl/WS checks)
  4. **Deviations / Decisions Made**
  5. **5-Line Walkthrough Notes** (concise plain-English explanation of the core logic)