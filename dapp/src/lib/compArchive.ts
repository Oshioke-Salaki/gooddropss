import type { Redis } from "@upstash/redis";
import { tierPrizeG, type CompConfig } from "@/lib/competition";
import { computeScores, type ScoreBoard } from "@/lib/competitionV2";

// Final standings of a points race, kept after the race is over.
//
// The live board only ever shows the race in the current config, so the moment
// the admin moves the config on to the next race, the last one's standings
// vanish. Each race's board is saved once it has closed: by the first board
// request after the close, or at the latest just before the admin switches the
// config to a new race. It is written once (NX) and never changed after.

export const FINAL_KEY = (id: string) => `gd:comp:final:${id}`;
/** Saved races, scored by when they ended, newest last. */
export const FINALS_INDEX = "gd:comp:finals";
/**
 * Wait this long after the close before saving. A board computed in the last
 * minute of the race can be served from the 60s score cache until then, and it
 * would miss that minute's drops.
 */
export const ARCHIVE_GRACE_SEC = 120;
/** Claimers kept per row: the board's details panel. */
const CLAIMERS_KEPT = 100;

export interface FinalRow {
  root: string; aliases: string[]; username: string | null;
  reach: number; reachPts: number; bigReach: number; claims: number; claimPts: number; refs: number;
  shopDays?: number; shopPts?: number;
  depth: number; depthFresh: number; downline: number; base: number; score: number; circleCut: number;
  dropsClaimed: number; gDropped: number; rank: number; prizeG: number;
  claimers: { root: string; username: string | null; referred: boolean; gG: number; big: boolean }[];
}

export interface FinalBoard {
  id: string;
  startsAt: number;
  endsAt: number;
  potWei: string;
  tiers: number[];
  /** Points per referral in that race, for the row details. */
  referralBonusWeight: number | null;
  savedAt: number;
  stats: ScoreBoard["stats"];
  participants: FinalRow[];
}

/** True once a race has closed long enough ago for its board to be final. */
export function archiveDue(cfg: Pick<CompConfig, "endsAt">, now: number): boolean {
  return now >= cfg.endsAt + ARCHIVE_GRACE_SEC;
}

/** The board as players saw it, fixed in time. Pure: names are passed in. */
export function buildFinalBoard(
  cfg: CompConfig, board: ScoreBoard, nameOf: Map<string, string | null>, savedAt: number,
): FinalBoard {
  const name = (r: string) => nameOf.get(r) ?? null;
  return {
    id: cfg.id, startsAt: cfg.startsAt, endsAt: cfg.endsAt, potWei: cfg.potWei, tiers: [...cfg.tiers],
    referralBonusWeight: cfg.referralBonusWeight ?? null, savedAt,
    stats: board.stats,
    participants: board.entries.map((a, i) => ({
      root: a.root,
      aliases: a.aliases ?? [],
      // A row that folds in a person's newer identity shows the name they use now.
      username: (a.aliases ?? []).map(name).find((n) => !!n) ?? name(a.root),
      reach: a.reach, reachPts: a.reachPts, bigReach: a.bigReach, claims: a.claims, claimPts: a.claimPts,
      refs: a.refs, shopDays: a.shopDays ?? 0, shopPts: a.shopPts ?? 0, depth: a.depth, depthFresh: a.depthFresh, downline: a.downline, base: a.base,
      score: a.score, circleCut: a.circleCut, dropsClaimed: a.dropsClaimed, gDropped: a.gDropped,
      rank: i + 1,
      prizeG: tierPrizeG(cfg, i + 1),
      claimers: a.claimers.slice(0, CLAIMERS_KEPT).map((c) => ({
        root: c.root, username: name(c.root), referred: c.referred, gG: c.gG, big: c.big,
      })),
    })),
  };
}

/** Every root a board names, for one batched username read. */
export function rootsOf(board: ScoreBoard): string[] {
  return [...new Set(board.entries.flatMap((a) => [a.root, ...(a.aliases ?? []), ...a.claimers.map((c) => c.root)]))];
}

/** Batch-resolve @usernames for a set of identity roots. */
export async function usernamesFor(redis: Redis, roots: string[]): Promise<Map<string, string | null>> {
  const nameOf = new Map<string, string | null>();
  if (roots.length === 0) return nameOf;
  const profiles = await redis.mget<({ username?: string } | null)[]>(...roots.map((r) => `gd:profile:${r}`));
  roots.forEach((r, i) => nameOf.set(r, profiles[i]?.username ?? null));
  return nameOf;
}

/** Instances that already know this race is saved skip the Redis check. */
const savedHere = new Set<string>();

/**
 * Saves the race's final board if it has closed and isn't saved yet. Pass the
 * board and names when the caller already has them; otherwise they're computed.
 * Returns true when the board is (now) saved, false when the race isn't over.
 */
export async function archiveIfDue(
  redis: Redis, cfg: CompConfig, now: number,
  have?: { board: ScoreBoard; nameOf?: Map<string, string | null> },
): Promise<boolean> {
  if (!cfg.id || !archiveDue(cfg, now)) return false;
  if (savedHere.has(cfg.id)) return true;
  if (await redis.exists(FINAL_KEY(cfg.id))) { savedHere.add(cfg.id); return true; }
  const board = have?.board ?? await computeScores(cfg);
  const nameOf = have?.nameOf ?? await usernamesFor(redis, rootsOf(board));
  const final = buildFinalBoard(cfg, board, nameOf, now);
  const wrote = await redis.set(FINAL_KEY(cfg.id), final, { nx: true });
  if (wrote) await redis.zadd(FINALS_INDEX, { score: cfg.endsAt, member: cfg.id });
  savedHere.add(cfg.id);
  return true;
}

export async function getFinalBoard(redis: Redis, id: string): Promise<FinalBoard | null> {
  return (await redis.get<FinalBoard>(FINAL_KEY(id))) ?? null;
}

/** The most recently ended race that isn't the one in the current config. */
export async function latestPastBoard(redis: Redis, currentId: string): Promise<FinalBoard | null> {
  const ids = await redis.zrange<string[]>(FINALS_INDEX, 0, 3, { rev: true });
  const id = ids.find((x) => x !== currentId);
  return id ? getFinalBoard(redis, id) : null;
}
