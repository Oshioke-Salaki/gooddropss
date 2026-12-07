// Players paused from claiming, by GoodDollar identity root, so every wallet
// linked to the same verified face is covered and a new wallet doesn't escape it.
// Reserved for proven cheating (e.g. faked GPS). Managed with scripts/ban.mjs.
//
// Server only.

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";

export const BANNED_MESSAGE =
  "This account has been paused from claiming drops. If you think this is a mistake, message the GoodDrops team.";

/** True when this identity root is paused. Fails open if Redis can't answer. */
export async function isBanned(redis: Redis | null, root: string): Promise<boolean> {
  if (!redis) return false;
  try {
    return (await redis.sismember(keys.banned(), root.toLowerCase())) === 1;
  } catch {
    return false;
  }
}

/** Every paused identity root (lowercase). Empty if Redis can't answer. */
export async function bannedRoots(redis: Redis | null): Promise<Set<string>> {
  if (!redis) return new Set();
  try {
    const all = (await redis.smembers<string[]>(keys.banned())) ?? [];
    return new Set(all.map((r) => r.toLowerCase()));
  } catch {
    return new Set();
  }
}

export interface PauseRecord {
  root: string;
  /** Unix seconds it was paused; null for pauses made before this was recorded. */
  at: number | null;
  reason: string | null;
}

/** Pause an identity root, recording when and why. */
export async function pausePlayer(redis: Redis, root: string, reason: string): Promise<void> {
  const r = root.toLowerCase();
  await redis.sadd(keys.banned(), r);
  await redis.hset(keys.bannedMeta(), { [r]: JSON.stringify({ at: Math.floor(Date.now() / 1000), reason: reason.trim().slice(0, 200) }) });
}

/** Unpause an identity root and forget its record. */
export async function unpausePlayer(redis: Redis, root: string): Promise<void> {
  const r = root.toLowerCase();
  await redis.srem(keys.banned(), r);
  await redis.hdel(keys.bannedMeta(), r);
}

/** Every paused root with its record, newest first. */
export async function listPaused(redis: Redis): Promise<PauseRecord[]> {
  const roots = [...(await bannedRoots(redis))];
  if (!roots.length) return [];
  const meta = (await redis.hgetall<Record<string, unknown>>(keys.bannedMeta())) ?? {};
  return roots
    .map((root) => {
      const raw = meta[root];
      let m: { at?: number; reason?: string } = {};
      try { m = typeof raw === "string" ? JSON.parse(raw) : ((raw as typeof m) ?? {}); } catch { /* keep empty */ }
      return { root, at: typeof m.at === "number" ? m.at : null, reason: typeof m.reason === "string" ? m.reason : null };
    })
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}
