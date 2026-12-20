// GoodDrops Wrapped: a player's year in numbers. Pure (no I/O) so it's tested;
// loading lives in lib/wrapped/load.ts and the words in lib/wrapped/copy.ts.
//
// Every number here comes from real records: drops found and hidden (the
// subgraph), shop payments, credited referrals, badges and the daily streak.
// Times are read in Nigeria time (UTC+1, no daylight saving), where most
// players are.

import { haversineDistance, gpsToDeg, parseDropHint, isWelcomeHint } from "@/lib/utils";
import { cityAt } from "@/lib/cities";
import type { Drop } from "@/types";

export const WRAPPED_YEAR = 2026;
const TZ_OFFSET_S = 3600; // Nigeria, UTC+1
const ZERO = "0x0000000000000000000000000000000000000000";

/** 1 Jan to 1 Jan, Nigeria time. */
export function yearBounds(year = WRAPPED_YEAR): { start: number; end: number } {
  return {
    start: Date.UTC(year, 0, 1) / 1000 - TZ_OFFSET_S,
    end: Date.UTC(year + 1, 0, 1) / 1000 - TZ_OFFSET_S,
  };
}

/** Another player, by identity. `wallet` draws their avatar. */
export interface Person { root: string; wallet: string; name: string | null; count: number }

export interface ShopVisit { spotId: string; ts: number }

export interface WrappedInput {
  username: string | null;
  claimed: Drop[];          // drops this person found (any year; filtered here)
  created: Drop[];          // drops this person hid (any year; filtered here)
  rootOf: (wallet: string) => string;
  root: string;
  shopVisits: ShopVisit[];
  shopNames: Record<string, string>;
  referrals: number;        // friends credited this year
  badges: number;           // badges earned this year
  bestStreak: number;       // best daily streak on record
  /** Paid GoodCash cash outs (any year; filtered here). */
  cashOuts?: { at: number; g: number; naira: number }[];
  /** Badge ids earned this year, oldest first. */
  badgeIds?: string[];
  /** Finds per player this year, for the rank. */
  findsByRoot: Map<string, number>;
  year?: number;
}

/** Bumped when the shape changes, so older cached stats are recomputed. */
export const STATS_VERSION = 5;

export interface WrappedStats {
  v?: number;
  year: number;
  username: string | null;
  activeDays: number;
  found: {
    count: number;
    g: number;
    legendary: number;
    biggest: { g: number; at: number; city: string | null } | null;
    first: { at: number; city: string | null } | null;
    cities: string[];
    topCity: string | null;
    hunters: number;      // different people whose drops they found
    /** The hider whose drops they found most; the name is filled in by the loader. */
    topHider: Person | null;
  };
  travel: {
    km: number;           // straight-line distance between finds, in order
    longestHopKm: number; // biggest gap between two finds in a row
    spots: number;        // distinct places (about 100 m apart)
  };
  rhythm: {
    fastestSec: number | null; // quickest find after a drop was hidden
    nightFinds: number;        // found between 10 pm and 5 am
    topHour: number | null;    // 0-23, Nigeria time
    topWeekday: string | null;
    topMonth: string | null;
    busiestDay: { date: string; finds: number } | null;
  };
  hid: {
    count: number;
    g: number;
    foundBy: number;      // different people who found their drops
    found: number;        // of their drops, how many were found
    riddles: number;
    biggest: { g: number; at: number } | null;
    /** Quickest someone found one of their drops this year, in seconds. */
    quickestFoundSec: number | null;
    /** The three people who found their drops most; names filled in by the loader. */
    topFinders: Person[];
  };
  /** The very first drop they ever hid, any year. */
  firstHide: {
    at: number;
    city: string | null;
    g: number;
    riddle: boolean;
    foundAfterSec: number | null; // null while it's still out there (or taken back)
  } | null;
  /** G$ turned into naira through GoodCash this year. */
  cashOut: { count: number; g: number; naira: number };
  /** Up to 6 badges earned this year, newest last. */
  badgeIds: string[];
  shops: { visits: number; places: number; top: string | null };
  friends: number;
  badges: number;
  bestStreak: number;
  rank: { position: number; of: number; topPercent: number } | null;
  persona: PersonaId;
}

export type PersonaId =
  | "hider" | "roamer" | "owl" | "sprinter" | "regular" | "recruiter" | "collector" | "explorer" | "rookie";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const g = (wei: bigint) => Number(wei) / 1e18;
const local = (ts: number) => new Date((ts + TZ_OFFSET_S) * 1000);
const dayKey = (ts: number) => local(ts).toISOString().slice(0, 10);
/** A real spot: not "no place" (0,0) and not a placeholder on whole degrees like (20,0). */
const hasPlace = (d: Drop) => !(d.lat === 0 && d.lng === 0) && !(d.lat % 1_000_000 === 0 && d.lng % 1_000_000 === 0);
const cityName = (d: Drop) => (hasPlace(d) ? cityAt(gpsToDeg(d.lat), gpsToDeg(d.lng))?.name ?? null : null);

function topOf<K>(counts: Map<K, number>): K | null {
  let best: K | null = null, n = 0;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}
const bump = <K,>(m: Map<K, number>, k: K, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

export function computeWrapped(input: WrappedInput): WrappedStats {
  const year = input.year ?? WRAPPED_YEAR;
  const { start, end } = yearBounds(year);
  const inYear = (t: number) => t >= start && t < end;

  // Welcome chests are a gift every new player gets, not a find.
  const claimed = input.claimed
    .filter((d) => d.status === 1 && inYear(d.claimedAt) && !isWelcomeHint(d.hint))
    .sort((a, b) => a.claimedAt - b.claimedAt);
  const created = input.created.filter((d) => inYear(d.createdAt));

  // ── Found
  const cityCounts = new Map<string, number>();
  const hunters = new Set<string>();
  const hiderCounts = new Map<string, number>();
  const walletOf = new Map<string, string>(); // root -> a wallet, for the avatar
  let total = 0, legendary = 0;
  let biggest: WrappedStats["found"]["biggest"] = null;
  for (const d of claimed) {
    const amt = g(d.amount);
    total += amt;
    if (amt >= 200) legendary++;
    const c = cityName(d);
    if (c) bump(cityCounts, c);
    const hr = input.rootOf(d.dropper);
    hunters.add(hr);
    if (hr !== input.root) { bump(hiderCounts, hr); if (!walletOf.has(hr)) walletOf.set(hr, d.dropper.toLowerCase()); }
    if (!biggest || amt > biggest.g) biggest = { g: amt, at: d.claimedAt, city: c };
  }
  hunters.delete(input.root);

  // ── Travel: straight lines between finds in the order they happened, kept
  // honest. Some drops sit at placeholder spots (out in the desert or the sea)
  // and some were found too quickly one after another to have been travelled,
  // so a find far from both its neighbours is skipped, and so is a hop faster
  // than anyone moves on the road. What's left is a true "at least".
  let meters = 0, longest = 0;
  const spots = new Set<string>();
  const placed = dropSpikes(claimed.filter(hasPlace));
  for (let i = 0; i < placed.length; i++) {
    const d = placed[i];
    spots.add(`${Math.round(gpsToDeg(d.lat) * 1000)}:${Math.round(gpsToDeg(d.lng) * 1000)}`);
    if (i === 0) continue;
    const p = placed[i - 1];
    const hop = km(p, d) * 1000;
    const hours = Math.max(d.claimedAt - p.claimedAt, 1) / 3600;
    if (hop / 1000 / hours > MAX_KMH && hop > 2000) continue; // a teleport, not a trip
    if (hop / 1000 > MAX_HOP_KM) continue;                     // a flight or a bad spot, not a hunt
    meters += hop;
    longest = Math.max(longest, hop);
  }

  // ── Rhythm
  const hours = new Map<number, number>(), weekdays = new Map<string, number>(), months = new Map<string, number>(), days = new Map<string, number>();
  let fastest: number | null = null, night = 0;
  for (const d of claimed) {
    const t = local(d.claimedAt);
    const h = t.getUTCHours();
    bump(hours, h);
    bump(weekdays, WEEKDAYS[t.getUTCDay()]);
    bump(months, MONTHS[t.getUTCMonth()]);
    bump(days, dayKey(d.claimedAt));
    if (h >= 22 || h < 5) night++;
    const lag = d.claimedAt - d.createdAt;
    if (lag > 0 && (fastest === null || lag < fastest)) fastest = lag;
  }
  const busiestKey = topOf(days);

  // ── Hid
  const foundBy = new Set<string>();
  const finderCounts = new Map<string, number>();
  let hidG = 0, hidFound = 0, riddles = 0, quickest: number | null = null;
  let bigHide: WrappedStats["hid"]["biggest"] = null;
  for (const d of created) {
    const amt = g(d.amount);
    hidG += amt;
    if (!bigHide || amt > bigHide.g) bigHide = { g: Math.round(amt), at: d.createdAt };
    if (parseDropHint(d.hint).hasRiddle) riddles++;
    if (d.status === 1 && d.claimer.toLowerCase() !== ZERO) {
      hidFound++;
      const lag = d.claimedAt - d.createdAt;
      if (lag > 0 && (quickest === null || lag < quickest)) quickest = lag;
      const r = input.rootOf(d.claimer);
      if (r !== input.root) {
        foundBy.add(r);
        bump(finderCounts, r);
        if (!walletOf.has(r)) walletOf.set(r, d.claimer.toLowerCase());
      }
    }
  }

  // ── Shops
  const visits = input.shopVisits.filter((v) => inYear(v.ts));
  const shopCounts = new Map<string, number>();
  for (const v of visits) bump(shopCounts, v.spotId);
  const topShop = topOf(shopCounts);

  // ── Active days: any day with a find, a hide or a shop visit.
  const active = new Set<string>([...days.keys()]);
  for (const d of created) active.add(dayKey(d.createdAt));
  for (const v of visits) active.add(dayKey(v.ts));

  // ── Rank by finds this year, among everyone with at least one.
  const mine = claimed.length;
  let rank: WrappedStats["rank"] = null;
  if (mine > 0) {
    const all = [...input.findsByRoot.values()].filter((n) => n > 0);
    const of = Math.max(all.length, 1);
    const position = all.filter((n) => n > mine).length + 1;
    rank = { position, of, topPercent: Math.max(1, Math.ceil((position / of) * 100)) };
  }

  // ── The first drop they ever hid (any year).
  const firstEver = [...input.created].sort((a, b) => a.createdAt - b.createdAt)[0];
  const firstHide: WrappedStats["firstHide"] = firstEver ? {
    at: firstEver.createdAt,
    city: cityName(firstEver),
    g: Math.round(g(firstEver.amount) * 100) / 100,
    riddle: parseDropHint(firstEver.hint).hasRiddle,
    foundAfterSec: firstEver.status === 1 && firstEver.claimedAt > firstEver.createdAt ? firstEver.claimedAt - firstEver.createdAt : null,
  } : null;
  const topHiderRoot = topOf(hiderCounts);

  const stats: WrappedStats = {
    v: STATS_VERSION,
    year,
    username: input.username,
    activeDays: active.size,
    found: {
      count: claimed.length,
      g: Math.round(total),
      legendary,
      biggest: biggest && { ...biggest, g: Math.round(biggest.g) },
      first: claimed[0] ? { at: claimed[0].claimedAt, city: cityName(claimed[0]) } : null,
      cities: [...cityCounts.keys()],
      topCity: topOf(cityCounts),
      hunters: hunters.size,
      topHider: topHiderRoot ? { root: topHiderRoot, wallet: walletOf.get(topHiderRoot)!, name: null, count: hiderCounts.get(topHiderRoot)! } : null,
    },
    travel: { km: round1(meters / 1000), longestHopKm: round1(longest / 1000), spots: spots.size },
    rhythm: {
      fastestSec: fastest,
      nightFinds: night,
      topHour: topOf(hours),
      topWeekday: topOf(weekdays),
      topMonth: topOf(months),
      busiestDay: busiestKey ? { date: busiestKey, finds: days.get(busiestKey)! } : null,
    },
    hid: { count: created.length, g: Math.round(hidG), foundBy: foundBy.size, found: hidFound, riddles, biggest: bigHide, quickestFoundSec: quickest,
      topFinders: [...finderCounts].sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([root, count]) => ({ root, wallet: walletOf.get(root)!, name: null, count })) },
    firstHide,
    badgeIds: (input.badgeIds ?? []).slice(-6),
    cashOut: cashOutsIn(input.cashOuts ?? [], inYear),
    shops: { visits: visits.length, places: shopCounts.size, top: topShop ? input.shopNames[topShop] ?? null : null },
    friends: input.referrals,
    badges: input.badges,
    bestStreak: input.bestStreak,
    rank,
    persona: "explorer",
  };
  stats.persona = personaOf(stats);
  return stats;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Faster than this between two finds, the hop isn't counted as travel. */
const MAX_KMH = 130;
const SPIKE_KM = 300;
/** No single hop between two finds counts for more than this. */
const MAX_HOP_KM = 1000;
const km = (a: Drop, b: Drop) => haversineDistance(gpsToDeg(a.lat), gpsToDeg(a.lng), gpsToDeg(b.lat), gpsToDeg(b.lng)) / 1000;

/** Drops finds that sit far from both neighbours while the neighbours are close: a bad location, not a trip. */
export function dropSpikes(list: Drop[]): Drop[] {
  return list.filter((d, i) => {
    const p = list[i - 1], n = list[i + 1];
    if (!p || !n) {
      // The first or last find: a spike only if it is far from its one neighbour and that neighbour is near the rest.
      const one = p ?? n, two = p ? list[i - 2] : list[i + 2];
      return !(one && two && km(d, one) > SPIKE_KM && km(one, two) < SPIKE_KM / 3);
    }
    return !(km(p, d) > SPIKE_KM && km(d, n) > SPIKE_KM && km(p, n) < Math.min(km(p, d), km(d, n)) / 2);
  });
}

function cashOutsIn(list: { at: number; g: number; naira: number }[], inYear: (t: number) => boolean) {
  const mine = list.filter((c) => inYear(c.at));
  return {
    count: mine.length,
    g: Math.round(mine.reduce((a, c) => a + c.g, 0)),
    naira: Math.round(mine.reduce((a, c) => a + c.naira, 0)),
  };
}

/** The one thing that defines their year. Order matters: the rarest trait wins. */
export function personaOf(s: WrappedStats): PersonaId {
  const finds = s.found.count;
  if (finds + s.hid.count < 3) return "rookie";
  if (s.hid.count >= 5 && s.hid.count >= finds) return "hider";
  if (finds >= 150) return "collector"; // a huge year outweighs any one habit
  if (s.friends >= 5) return "recruiter";
  if (s.travel.longestHopKm >= 50 || s.travel.km >= 150) return "roamer";
  if (finds >= 5 && s.rhythm.nightFinds / finds >= 0.35) return "owl";
  if (s.rhythm.fastestSec !== null && s.rhythm.fastestSec <= 180) return "sprinter";
  if (s.shops.visits >= 3) return "regular";
  if (finds >= 30) return "collector";
  return "explorer";
}

/** True when there's enough of a year to tell a story. */
export function hasYear(s: WrappedStats): boolean {
  return s.found.count + s.hid.count + s.shops.visits + (s.cashOut?.count ?? 0) > 0;
}

/**
 * Distance made relatable. Straight lines between finds understate the real
 * walk, so the copy always says "at least".
 */
export function distanceLike(km: number): { n: number; unit: string } | null {
  if (km < 0.1) return null;
  if (km < 5) return { n: Math.max(1, Math.round((km * 1000) / 105)), unit: "football pitches" };
  if (km < 760) return { n: round1(km / 42.195), unit: "marathons" };
  return { n: round1(km / 760), unit: "Lagos to Abuja road trips" };
}
