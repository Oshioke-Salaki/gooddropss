// One internet connection, two accounts, two faraway places at about the same
// time: the sign of someone faking GPS for several accounts from one spot
// (Dec 2026: four accounts "in" four cities, all on one connection, each keeping
// just under our speed limits). It only ever warns. Phone networks put strangers
// behind one address, so a single match proves nothing; a pair that keeps
// matching, or matches again after moving to a new connection, is hard to explain.

import { haversineM } from "@/lib/coverage";

/** Closer than this isn't "somewhere else". */
export const APART_KM = 50;
/** How close in time two claims must be to compare them. */
export const WINDOW_S = 60 * 60;
/** Matches nearer in time than this are one sighting, however many drops were claimed. */
export const SIGHTING_S = 30 * 60;
export const KEEP_DAYS = 30;

export type Spot = { root: string; lat: number; lng: number; t: number };
/** Two accounts far apart on one connection. `a` sorts before `b`. */
export type Match = { a: string; b: string; conn: string; km: number; mins: number; t: number };

export const pairKey = (x: string, y: string) => [x.toLowerCase(), y.toLowerCase()].sort().join("|");

/** Compare a claim with the others lately made on its connection: at most one match per other account. */
export function findMatches(me: Spot, others: Spot[], conn: string): Match[] {
  const best = new Map<string, Match>();
  for (const o of others) {
    if (o.root === me.root) continue;
    const gap = Math.abs(me.t - o.t);
    const km = haversineM(me, o) / 1000;
    if (gap > WINDOW_S || km < APART_KM) continue;
    const [a, b] = pairKey(me.root, o.root).split("|");
    const m = { a, b, conn, km: Math.round(km), mins: Math.round(gap / 60), t: me.t };
    const seen = best.get(o.root);
    if (!seen || m.mins < seen.mins) best.set(o.root, m); // closest in time says the most
  }
  return [...best.values()];
}

export type Warning = {
  roots: string[];
  /** False: seen once or twice on one connection, which two strangers can manage. */
  strong: boolean;
  sightings: number;
  connections: number;
  lastAt: number;
  /** The clearest match: far apart, close in time. */
  example: Match;
  /** To dismiss it. */
  pairs: string[];
};

const speed = (m: Match) => m.km / Math.max(m.mins, 1);
const sightings = (ms: Match[]) => {
  let n = 0; let last = -Infinity;
  for (const t of ms.map((m) => m.t).sort((x, y) => x - y)) if (t - last > SIGHTING_S) { n++; last = t; }
  return n;
};

/**
 * Turn saved matches into warnings: accounts that keep matching each other are
 * one group. Leaves out what an admin dismissed (until it happens again) and
 * groups where everyone is already paused.
 */
export function toWarnings(matches: Match[], opts: { now: number; paused: Set<string>; dismissed: Record<string, number> }): Warning[] {
  const pairs = new Map<string, Match[]>();
  for (const m of matches) {
    const k = pairKey(m.a, m.b);
    if (opts.now - m.t > KEEP_DAYS * 86_400 || m.t <= (opts.dismissed[k] ?? 0)) continue;
    pairs.set(k, [...(pairs.get(k) ?? []), m]);
  }
  const isStrong = (ms: Match[]) => sightings(ms) >= 3 || new Set(ms.map((m) => m.conn)).size >= 2;

  // Join strong pairs that share an account into one group.
  const parent = new Map<string, string>();
  const find = (x: string): string => { const p = parent.get(x) ?? x; return p === x ? x : find(p); };
  for (const [k, ms] of pairs) if (isStrong(ms)) { const [a, b] = k.split("|"); parent.set(find(a), find(b)); parent.set(find(b), find(b)); }

  const groups = new Map<string, { strong: boolean; keys: string[] }>();
  for (const [k, ms] of pairs) {
    const [a, b] = k.split("|");
    const together = parent.has(a) && parent.has(b) && find(a) === find(b);
    const id = together ? find(a) : k;
    const g = groups.get(id) ?? { strong: together || isStrong(ms), keys: [] };
    g.keys.push(k); groups.set(id, g);
  }
  return [...groups.values()].map(({ strong, keys }): Warning => {
    const ms = keys.flatMap((k) => pairs.get(k)!);
    return {
      roots: [...new Set(keys.flatMap((k) => k.split("|")))].sort(), strong, pairs: keys,
      sightings: sightings(ms), connections: new Set(ms.map((m) => m.conn)).size,
      lastAt: Math.max(...ms.map((m) => m.t)), example: ms.reduce((x, y) => (speed(y) > speed(x) ? y : x)),
    };
  })
    .filter((w) => w.roots.some((r) => !opts.paused.has(r)))
    .sort((x, y) => Number(y.strong) - Number(x.strong) || y.lastAt - x.lastAt);
}
