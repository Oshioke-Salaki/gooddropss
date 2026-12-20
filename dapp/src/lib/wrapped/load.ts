// Loads one person's Wrapped: their year from the records, plus the words.
// Server only. Identity-scoped: every wallet linked to the same GoodDollar
// identity counts as one person, like the rest of the app.
//
// Cost guards for the Claude-written words (lib/wrapped/ai):
// - written once per person and kept for the year; rewritten only when their
//   numbers change and the old words are over 6 hours old
// - only for people with a real year (3+ finds, hides or shop visits)
// - at most DAILY_WRITE_CAP new sets a day across everyone; past it, people get
//   the hand-written words and Claude's arrive on a later visit

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { fetchAllDrops, fetchHunterProfile } from "@/lib/subgraph";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { resolveRoots } from "@/lib/roots";
import { ensurePayerIndex } from "@/lib/spotPaymentStore";
import { getSpots } from "@/lib/spotStore";
import { getUsername } from "@/lib/serverProfile";
import { paidRecords, store as cashOutStore } from "@/lib/goodcashServer";
import { isWelcomeHint } from "@/lib/utils";
import { computeWrapped, STATS_VERSION, WRAPPED_YEAR, yearBounds, type ShopVisit, type WrappedStats } from "@/lib/wrapped/stats";
import { fallbackWords, type WrappedWords } from "@/lib/wrapped/copy";
import { canWrite, writeWords } from "@/lib/wrapped/ai";

const STATS_TTL_S = 10 * 60;
const WORDS_TTL_S = 400 * 86_400;
const REWRITE_AFTER_S = 6 * 3600;
const DAILY_WRITE_CAP = 1500;
// How long a first open waits for Claude. Past this the hand-written words
// show straight away and Claude's land in storage for the next open.
const WRITE_WAIT_MS = 12_000;
const ZERO = "0x0000000000000000000000000000000000000000";

export interface Wrapped {
  stats: WrappedStats;
  words: WrappedWords;
  /** "claude" when Claude wrote the words, "standard" for the hand-written set. */
  by: "claude" | "standard";
}

interface StoredWords { fp: string; at: number; words: WrappedWords }

/** The year in numbers, cached for a few minutes. */
export async function loadWrappedStats(redis: Redis, address: string, year = WRAPPED_YEAR): Promise<WrappedStats | null> {
  const addr = address.toLowerCase();
  const root = await resolveIdentityRoot(addr);
  const cached = await redis.get<WrappedStats>(keys.wrappedStats(year, root)).catch(() => null);
  if (cached && cached.v === STATS_VERSION) return cached;

  const [profile, all, username] = await Promise.all([fetchHunterProfile(addr), fetchAllDrops(), getUsername(addr)]);
  if (!profile) return null;

  // Everyone's roots (cached by resolveRoots) for "different people" and the rank.
  const people = new Set<string>([addr]);
  for (const d of all) {
    people.add(d.dropper.toLowerCase());
    if (d.claimer && d.claimer.toLowerCase() !== ZERO) people.add(d.claimer.toLowerCase());
  }
  const roots = await resolveRoots([...people]);
  const rootOf = (w: string) => roots.get(w.toLowerCase()) ?? w.toLowerCase();

  const { start, end } = yearBounds(year);
  const findsByRoot = new Map<string, number>();
  for (const d of all) {
    if (d.status !== 1 || d.claimedAt < start || d.claimedAt >= end || isWelcomeHint(d.hint)) continue;
    const r = rootOf(d.claimer);
    findsByRoot.set(r, (findsByRoot.get(r) ?? 0) + 1);
  }

  // This person's wallets: the one asked about plus any that hid or found for them.
  const wallets = new Set<string>([addr]);
  for (const d of profile.dropsCreated) wallets.add(d.dropper.toLowerCase());
  for (const d of profile.dropsClaimed) wallets.add(d.claimer.toLowerCase());

  const [shopVisits, referrals, badgeIds, bestStreak, cashOuts] = await Promise.all([
    loadShopVisits(redis, [...wallets]),
    redis.zcount(keys.referralCredited(root), start, end - 1).catch(() => 0),
    redis.zrange<string[]>(keys.badgesOf(root), start, end - 1, { byScore: true }).catch(() => [] as string[]),
    loadBestStreak(redis, root),
    loadCashOuts(root, wallets),
  ]);
  const shopIds = [...new Set(shopVisits.map((v) => v.spotId))];
  const spots = shopIds.length ? await getSpots(redis, shopIds).catch(() => []) : [];

  const stats = computeWrapped({
    username,
    claimed: profile.dropsClaimed,
    created: profile.dropsCreated,
    rootOf,
    root,
    shopVisits,
    shopNames: Object.fromEntries(spots.map((s) => [s.id, s.name])),
    referrals: Number(referrals) || 0,
    badges: badgeIds.length,
    badgeIds: badgeIds.map(String),
    cashOuts,
    bestStreak,
    findsByRoot,
    year,
  });
  // Names for the people on the cards (usernames are public in the app).
  const others = [stats.found.topHider, ...stats.hid.topFinders].filter((p): p is NonNullable<typeof p> => !!p);
  await Promise.all(others.map(async (p) => { p.name = await getUsername(p.root).catch(() => null); }));
  await redis.set(keys.wrappedStats(year, root), stats, { ex: STATS_TTL_S }).catch(() => {});
  return stats;
}

async function loadShopVisits(redis: Redis, wallets: string[]): Promise<ShopVisit[]> {
  try {
    await ensurePayerIndex(redis);
    const p = redis.pipeline();
    for (const w of wallets) p.zrange(keys.spotPayer(w), 0, -1, { withScores: true });
    const res = (await p.exec()) as unknown[];
    const out: ShopVisit[] = [];
    for (const r of res) {
      if (!Array.isArray(r)) continue;
      for (let i = 0; i + 1 < r.length; i += 2) {
        const spotId = String(r[i]).split("|")[0];
        if (spotId) out.push({ spotId, ts: Number(r[i + 1]) });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Their paid GoodCash cash outs, matched by identity or by any of their wallets. */
async function loadCashOuts(root: string, wallets: Set<string>): Promise<{ at: number; g: number; naira: number }[]> {
  try {
    const s = cashOutStore();
    if (!s) return [];
    const r = root.toLowerCase();
    return (await paidRecords(s))
      .filter((p) => p.root?.toLowerCase() === r || wallets.has(p.wallet?.toLowerCase()))
      .map((p) => ({ at: Math.floor(Date.parse(p.paidAt) / 1000), g: Number(p.amountG) || 0, naira: Number(p.naira) || 0 }))
      .filter((p) => Number.isFinite(p.at));
  } catch {
    return [];
  }
}

async function loadBestStreak(redis: Redis, root: string): Promise<number> {
  try {
    const raw = await redis.get<string | { best?: number }>(keys.streak(root));
    const s = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Number(s?.best) || 0;
  } catch {
    return 0;
  }
}

/** The numbers that change the words. Small changes (one more find) don't. */
export function wordsFingerprint(s: WrappedStats): string {
  const band = (n: number) => (n < 10 ? n : n < 50 ? Math.floor(n / 5) * 5 : Math.floor(n / 25) * 25);
  return [s.persona, band(s.found.count), band(s.hid.count), band(s.shops.visits), band(s.friends), Math.floor(s.travel.km / 10)].join(":");
}

/** Numbers plus words. `allowWrite` false never calls Claude (used by images and crawlers). */
export async function loadWrapped(
  redis: Redis,
  address: string,
  opts: { allowWrite: boolean; year?: number; keepAlive?: (work: Promise<unknown>) => void } = { allowWrite: false },
): Promise<Wrapped | null> {
  const year = opts.year ?? WRAPPED_YEAR;
  const stats = await loadWrappedStats(redis, address, year);
  if (!stats) return null;
  const root = await resolveIdentityRoot(address.toLowerCase());
  const key = keys.wrappedWords(year, root);
  const fp = wordsFingerprint(stats);
  const stored = await redis.get<StoredWords>(key).catch(() => null);
  const now = Math.floor(Date.now() / 1000);

  const fresh = stored && (stored.fp === fp || now - stored.at < REWRITE_AFTER_S);
  if (fresh) return { stats, words: stored.words, by: "claude" };

  const real = stats.found.count + stats.hid.count + stats.shops.visits >= 3;
  if (opts.allowWrite && real && canWrite() && (await claimWrite(redis, key)) && (await underDailyCap(redis, now))) {
    const writing = writeWords(stats)
      .then(async (words) => {
        if (words) await redis.set(key, { fp, at: now, words } satisfies StoredWords, { ex: WORDS_TTL_S }).catch(() => {});
        return words;
      })
      .catch(() => null);
    const words = await Promise.race([writing, new Promise<undefined>((r) => setTimeout(r, WRITE_WAIT_MS))]);
    if (words) return { stats, words, by: "claude" };
    if (words === undefined) opts.keepAlive?.(writing); // still writing: let it finish after we answer
  }
  if (stored) return { stats, words: stored.words, by: "claude" };
  return { stats, words: fallbackWords(stats), by: "standard" };
}

/** One writer per person at a time, so two tabs opening at once pay once. */
async function claimWrite(redis: Redis, key: string): Promise<boolean> {
  try {
    return (await redis.set(`${key}:writing`, 1, { nx: true, ex: 90 })) === "OK";
  } catch {
    return false;
  }
}

async function underDailyCap(redis: Redis, now: number): Promise<boolean> {
  try {
    const day = new Date(now * 1000).toISOString().slice(0, 10);
    const k = keys.wrappedWritten(day);
    const n = await redis.incr(k);
    if (n === 1) await redis.expire(k, 2 * 86_400);
    return n <= DAILY_WRITE_CAP;
  } catch {
    return false;
  }
}
