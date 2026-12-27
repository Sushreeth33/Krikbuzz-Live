import crypto from "node:crypto";
import type { Redis } from "ioredis";

export const CHAT_RL_MAX_MESSAGES = 5;
export const CHAT_RL_WINDOW_MS = 10_000;
export const CHAT_RL_TTL_SECONDS = 15;

/**
 * Atomic sliding-window rate limiter Lua script:
 * - Uses Redis server TIME (immune to app-instance clock skew)
 * - Uses unique members `${nowMs}:${randomId}` so concurrent messages
 *   in the exact same millisecond never overwrite each other
 * - Sets EXPIRE 15 so inactive keys auto-evict
 *
 * Returns: { allowed (0|1), remaining, retryAfterSeconds }
 */
export const CHAT_RATE_LIMIT_LUA = `
local key = KEYS[1]
local windowMs = tonumber(ARGV[1])
local maxMsgs = tonumber(ARGV[2])
local uniqueSuffix = ARGV[3]
local ttlSeconds = tonumber(ARGV[4])

local timeParts = redis.call('TIME')
local nowMs = (tonumber(timeParts[1]) * 1000) + math.floor(tonumber(timeParts[2]) / 1000)
local cutoff = nowMs - windowMs

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)

if count >= maxMsgs then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterMs = windowMs
  if oldest[2] then
    retryAfterMs = math.max(1000, windowMs - (nowMs - tonumber(oldest[2])))
  end
  redis.call('EXPIRE', key, ttlSeconds)
  return {0, 0, math.ceil(retryAfterMs / 1000)}
end

local member = tostring(nowMs) .. ':' .. uniqueSuffix
redis.call('ZADD', key, nowMs, member)
redis.call('EXPIRE', key, ttlSeconds)
return {1, maxMsgs - count - 1, 0}
`;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface ChatRateLimiter {
  check(userId: string): Promise<RateLimitResult>;
}

export function createRedisChatRateLimiter(
  redisPub: Redis,
  maxMessages = CHAT_RL_MAX_MESSAGES,
  windowMs = CHAT_RL_WINDOW_MS,
): ChatRateLimiter {
  return {
    async check(userId: string): Promise<RateLimitResult> {
      const key = `rl:chat:${userId}`;
      const randomId = crypto.randomBytes(6).toString("hex");
      const raw = (await redisPub.eval(
        CHAT_RATE_LIMIT_LUA,
        1,
        key,
        String(windowMs),
        String(maxMessages),
        randomId,
        String(CHAT_RL_TTL_SECONDS),
      )) as [number, number, number];

      return {
        allowed: Number(raw[0]) === 1,
        remaining: Number(raw[1]),
        retryAfterSeconds: Number(raw[2]),
      };
    },
  };
}

/**
 * Exact-semantics in-memory fallback (used in tests or temporary Redis outage).
 * Uses unique `${nowMs}:${randomId}` entries matching the Lua script behavior.
 */
export function createInMemoryChatRateLimiter(
  maxMessages = CHAT_RL_MAX_MESSAGES,
  windowMs = CHAT_RL_WINDOW_MS,
): ChatRateLimiter {
  const buckets = new Map<string, Array<{ member: string; ts: number }>>();
  const pruneTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, entries] of buckets.entries()) {
      const fresh = entries.filter((entry) => entry.ts > cutoff);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, fresh);
      }
    }
  }, Math.max(windowMs, 60_000));
  pruneTimer.unref();

  return {
    async check(userId: string): Promise<RateLimitResult> {
      const nowMs = Date.now();
      const cutoff = nowMs - windowMs;
      const existing = (buckets.get(userId) ?? []).filter(
        (entry) => entry.ts > cutoff,
      );

      if (existing.length >= maxMessages) {
        const oldestTs = existing[0]?.ts ?? nowMs;
        const retryAfterMs = Math.max(1000, windowMs - (nowMs - oldestTs));
        buckets.set(userId, existing);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        };
      }

      const member = `${nowMs}:${crypto.randomBytes(6).toString("hex")}`;
      existing.push({ member, ts: nowMs });
      buckets.set(userId, existing);

      return {
        allowed: true,
        remaining: maxMessages - existing.length,
        retryAfterSeconds: 0,
      };
    },
  };
}
