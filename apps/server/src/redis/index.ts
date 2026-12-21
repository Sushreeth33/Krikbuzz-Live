import { Redis } from "ioredis";
import { env } from "../env.js";

export interface RedisClients {
  redisPub: Redis;
  redisSub: Redis;
  close: () => Promise<void>;
}

/**
 * Creates two dedicated `ioredis` connections per server instance:
 * - `redisPub` for publishing events and running commands (e.g. Lua rate limiting)
 * - `redisSub` strictly for Pub/Sub subscriptions (cannot issue normal commands while subscribed)
 */
export function createRedisClients(redisUrl: string = env.REDIS_URL): RedisClients {
  const options = {
    lazyConnect: true,
    maxRetriesPerRequest: 3,
  };

  const redisPub = new Redis(redisUrl, options);
  const redisSub = new Redis(redisUrl, options);

  const close = async (): Promise<void> => {
    await Promise.allSettled([redisPub.quit(), redisSub.quit()]);
  };

  return { redisPub, redisSub, close };
}
