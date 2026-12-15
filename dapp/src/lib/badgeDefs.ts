import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { BUILTIN_BADGES, badgeTypeId, parseCustomDef, type BadgeDef, type BadgeSetDef } from "@/lib/badges";

/**
 * Badge definitions as every route sees them: the builtins plus the ones made
 * in admin. Customs go through parseCustomDef, so a bad row is skipped (never
 * thrown) and can never shadow a builtin or claim the Limited tier without a cap.
 */
export async function loadDefs(redis: Redis): Promise<BadgeDef[]> {
  const custom = (await redis.hgetall<Record<string, unknown>>(keys.badgeDefs())) ?? {};
  const customDefs = Object.values(custom).map(parseCustomDef).filter((d): d is BadgeDef => d !== null);
  return [...BUILTIN_BADGES, ...customDefs];
}

export async function loadSets(redis: Redis): Promise<BadgeSetDef[]> {
  const raw = (await redis.hgetall<Record<string, unknown>>(keys.badgeSets())) ?? {};
  return Object.values(raw)
    .map((r) => { try { return (typeof r === "string" ? JSON.parse(r) : r) as BadgeSetDef; } catch { return null; } })
    .filter((s): s is BadgeSetDef => !!s?.id && Array.isArray(s.badgeIds));
}

// keccak of 62 slugs is cheap, but there is no reason to redo it per request.
let builtinByType: Map<bigint, BadgeDef> | null = null;

/** A decimal uint256 typeId (tokenURI = baseURI + typeId) back to its badge. */
export async function defForTypeId(redis: Redis | null, typeIdStr: string): Promise<BadgeDef | null> {
  if (!/^\d{1,80}$/.test(typeIdStr)) return null;
  const target = BigInt(typeIdStr);
  builtinByType ??= new Map(BUILTIN_BADGES.map((b) => [badgeTypeId(b.id), b]));
  const hit = builtinByType.get(target);
  if (hit) return hit;
  if (!redis) return null;
  for (const d of await loadDefs(redis)) if (!d.builtin && badgeTypeId(d.id) === target) return d;
  return null;
}
