// Where shared-connection warnings are kept (rules in lib/sharedConnection).
// Server only. Connections are stored as a hash, never the address, and
// positions to about a kilometre, for two hours.

import { createHash } from "node:crypto";
import type { Redis } from "@upstash/redis";
import { bannedRoots } from "@/lib/bans";
import { keys } from "@/lib/redis";
import { findMatches, toWarnings, WINDOW_S, type Match, type Spot, type Warning } from "@/lib/sharedConnection";

const PER_CONNECTION = 60;  // a busy phone network can't grow the list without end
const MATCHES_KEPT = 1000;

/** One connection, as a hash. An IPv6 customer owns a whole /64, so count that as one. */
export function connectionId(ip: string): string {
  const net = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
  return createHash("sha256").update(`gd-conn:${net}`).digest("hex").slice(0, 16);
}

const parse = <T,>(v: unknown): T | null => {
  try { return (typeof v === "string" ? JSON.parse(v) : v) as T; } catch { return null; }
};

/** Remember where this connection just claimed, and save any match. One storage request, two on a match. */
export async function noteClaim(redis: Redis, ip: string, claim: Spot): Promise<Match[]> {
  const conn = connectionId(ip);
  const near = (n: number) => Math.round(n * 100) / 100;
  const me: Spot = { root: claim.root.toLowerCase(), lat: near(claim.lat), lng: near(claim.lng), t: claim.t };
  const key = keys.connClaims(conn);
  const [before] = await redis.pipeline()
    .lrange(key, 0, PER_CONNECTION - 1).lpush(key, JSON.stringify(me)).ltrim(key, 0, PER_CONNECTION - 1).expire(key, WINDOW_S * 2)
    .exec<[unknown[], number, string, number]>();
  const others = (before ?? []).map((x) => parse<Spot>(x)).filter((x): x is Spot => !!x && typeof x.root === "string");
  const found = findMatches(me, others, conn);
  if (found.length) {
    const log = keys.connMatches();
    await redis.pipeline().lpush(log, ...found.map((m) => JSON.stringify(m))).ltrim(log, 0, MATCHES_KEPT - 1).exec();
  }
  return found;
}

export async function readWarnings(redis: Redis, now = Math.floor(Date.now() / 1000)): Promise<{ warnings: Warning[]; paused: Set<string> }> {
  const [raw, ok, paused] = await Promise.all([
    redis.lrange(keys.connMatches(), 0, MATCHES_KEPT - 1), redis.hgetall<Record<string, unknown>>(keys.connDismissed()), bannedRoots(redis),
  ]);
  const matches = raw.map((x) => parse<Match>(x)).filter((x): x is Match => !!x && typeof x.a === "string" && typeof x.t === "number");
  const dismissed = Object.fromEntries(Object.entries(ok ?? {}).map(([k, v]) => [k, Number(v) || 0]));
  return { warnings: toWarnings(matches, { now, paused, dismissed }), paused };
}

/** Hide these pairs until they match again. */
export async function dismissPairs(redis: Redis, pairs: string[], now = Math.floor(Date.now() / 1000)): Promise<void> {
  await redis.hset(keys.connDismissed(), Object.fromEntries(pairs.map((p) => [p, now])));
}
