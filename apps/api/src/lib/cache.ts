import Redis from "ioredis";
import { config } from "../config";
import { logger } from "./logger";

// Redis is optional (local Docker only). Without it, or if it is down, we compute directly.
const redis = config.REDIS_URL ? new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false }) : null;
redis?.on("error", (e) => logger.debug({ err: e.message }, "redis unavailable"));
redis?.connect().catch(() => undefined);

export async function cached<T>(key: string, ttlSec: number, compute: () => Promise<T>): Promise<T> {
  if (redis?.status === "ready") {
    try {
      const hit = await redis.get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch { /* fall through to compute */ }
  }
  const value = await compute();
  if (redis?.status === "ready") redis.set(key, JSON.stringify(value), "EX", ttlSec).catch(() => undefined);
  return value;
}
export const cacheStatus = () => (redis ? redis.status : "disabled");
export const closeCache = () => redis?.quit().catch(() => undefined);
