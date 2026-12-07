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
