// One player's money, for the team: what we last sent them and where it went.
// SERVER ONLY.
//
// Built to cost little. Drops, names and linked wallets come from what the app
// already holds. Only G$ transfers are read from the chain: what the team sent
// (one shared list for all players), and the player's own transfers from their
// last top-up onwards. Both are saved, so a second check reads only new blocks.

import type { Redis } from "@upstash/redis";
import { ADMIN_ADDRESSES } from "@/lib/admins";
import { AON_SEEDER } from "@/lib/alwaysOn/address";
import { bannedRoots, isBanned } from "@/lib/bans";
import { getBoardSnapshot, type BoardSnapshot } from "@/lib/boardSnapshot";
import { ERC20_ABI, G_TOKEN_ADDRESS, GOOD_DROPS_ADDRESS, REWARD_WALLET_ADDRESS } from "@/lib/contracts";
import { GOODCASH_ROUTER, GOODDROPS_FEE_WALLET } from "@/lib/goodcash";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { publicClient } from "@/lib/publicClient";
import { keys } from "@/lib/redis";
import { checkVerified, resolveRoots } from "@/lib/roots";
import { memo } from "@/lib/serverCache";
import { listSpots } from "@/lib/spotStore";
import { parseDropHint } from "@/lib/utils";
import { DROP_STATUS } from "@/types";
import { byTime, pickTopUp, sinceTopUp, type Kind, type MoneyEvent, type PlayerDrop, type PlayerFind, type SinceTopUp } from "./trail";
import { blockAt, growSpan, readHead, readTransfers, type Head, type Span } from "./transfers";

const DAY = 86_400;
/** How far back we look for a top-up the first time. The saved list only grows after that. */
const SENT_DAYS = 30;
/** With no top-up to start from, how much recent activity to show. */
const PLAIN_DAYS = 7;
/** Always show at least this much activity, even right after a top-up. */
const MIN_DAYS = 2;
const KEEP_S = 45 * DAY;
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const UBI = "0x43d72ff17701b2da814620735c39c620ce0ea4a1";
const DROPS = GOOD_DROPS_ADDRESS.toLowerCase();
const REWARD = REWARD_WALLET_ADDRESS.toLowerCase();
const ROUTER = GOODCASH_ROUTER.toLowerCase();
const OWNER = GOODDROPS_FEE_WALLET.toLowerCase();
const TEAM = new Set(ADMIN_ADDRESSES);

const toG = (wei: bigint | string) => Number(BigInt(wei) / 10n ** 16n) / 100;

interface Profile { username?: string; avatar?: string }
export interface SentRow { id: string; root: string; address: string; username: string | null; g: number; ts: number; paused: boolean }

export interface MoneyReport {
  root: string;
  address: string;
  username: string | null;
  wallets: number;
  verified: boolean;
  paused: boolean;
  balanceG: number;
  /** Everything the team sent them that we know of, newest first. */
  topUps: { id: string; g: number; ts: number }[];
  since: SinceTopUp | null;
  /** Newest first. */
  events: MoneyEvent[];
  /** Newest first. */
  drops: PlayerDrop[];
  /** Activity is complete from this time on. */
  from: number;
  at: number;
}

// ── What the team sent ──────────────────────────────────────────────────────

/** Every G$ transfer out of the team wallets, at most a minute old. */
function teamSent(redis: Redis): Promise<{ span: Span; head: Head }> {
  return memo("pm:sent", 60_000, async () => {
    const [saved, head] = await Promise.all([redis.get<Span>(keys.teamSent()), readHead()]);
    const start = blockAt(head, head.ts - SENT_DAYS * DAY);
    const span = await growSpan(saved, [...TEAM], Math.min(start, saved?.from ?? start), head, (a, b) => readTransfers([...TEAM], a, b, "out", head));
    await redis.set(keys.teamSent(), span);
    return { span, head };
  });
}

/** Players the team sent G$ to lately, newest first, one row each. */
export async function recentlySent(redis: Redis, limit = 30): Promise<SentRow[]> {
  const [{ span }, snap] = await Promise.all([teamSent(redis), getBoardSnapshot()]);
  const apps = new Set([DROPS, REWARD, ROUTER, UBI, AON_SEEDER, ...TEAM]);
  const rows = new Map<string, SentRow>();
  for (const r of [...span.rows].reverse()) {
    if (apps.has(r.to)) continue;
    const root = snap.roots.get(r.to) ?? r.to;
    if (!rows.has(root)) rows.set(root, { id: `${r.tx}:${r.logIndex}`, root, address: r.to, username: null, g: toG(r.wei), ts: r.ts, paused: false });
    if (rows.size >= limit) break;
  }
  const list = [...rows.values()];
  const [profiles, paused] = await Promise.all([profilesOf(redis, list.flatMap((r) => [r.root, r.address])), bannedRoots(redis)]);
  return list.map((r) => ({ ...r, paused: paused.has(r.root), username: (profiles.get(r.root) ?? profiles.get(r.address))?.username ?? null }));
}

// ── One player ──────────────────────────────────────────────────────────────

/** A wallet address, or a username with or without @, as a wallet. Null when nobody has that name. */
export async function findPlayer(redis: Redis, who: string): Promise<string | null> {
  const w = who.trim().replace(/^@/, "").toLowerCase();
  if (ADDR_RE.test(w)) return w;
  if (!w || w.length > 40) return null;
  const a = await redis.get<string>(`gd:username:${w}`);
  return a ? String(a).toLowerCase() : null;
}

export function moneyReport(redis: Redis, address: string, picked: string | null): Promise<MoneyReport> {
  return memo(`pm:${address}:${picked ?? ""}`, 30_000, () => build(redis, address, picked));
}

async function build(redis: Redis, address: string, picked: string | null): Promise<MoneyReport> {
  const [root, snap, sent] = await Promise.all([resolveIdentityRoot(address), getBoardSnapshot(), teamSent(redis)]);
  const { head } = sent;
  const saved = await redis.get<Span>(keys.playerMoney(root));
  const wallets = new Set([root.toLowerCase(), address, ...(saved?.wallets ?? [])]);
  for (const [w, r] of snap.roots) if (r === root) wallets.add(w);

  let span = await readPlayer(redis, root, saved, wallets, picked, sent);
  // A wallet they sent G$ to can turn out to be another of their own.
  const strangers = new Set(span.rows.flatMap((r) => [r.from, r.to]).filter((a) => !wallets.has(a) && !snap.roots.has(a) && !KNOWN.has(a)));
  const extra = strangers.size ? await resolveRoots([...strangers]) : new Map<string, string>();
  const mine = [...extra].filter(([, r]) => r === root).map(([w]) => w);
  if (mine.length) {
    mine.forEach((w) => wallets.add(w));
    span = await readPlayer(redis, root, span, wallets, picked, sent);
  }

  const rootOf = (w: string) => snap.roots.get(w) ?? extra.get(w) ?? w;
  const rows = span.rows.filter((r) => !(wallets.has(r.from) && wallets.has(r.to)));
  const [people, spots, paused, chain] = await Promise.all([
    profilesOf(redis, [root, address, ...rows.flatMap((r) => [r.from, r.to]).filter((a) => !KNOWN.has(a)).flatMap((a) => [a, rootOf(a)])]),
    memo("pm:spots", 5 * 60_000, () => listSpots(redis, ["active", "suspended"])),
    isBanned(redis, root),
    Promise.all([balance([...wallets]), checkVerified([root])]),
  ]);
  const shops = new Map(spots.map((s) => [s.wallet?.toLowerCase(), s.name]));
  const drops = await playerDrops(redis, snap, wallets, head.ts);
  const events = rows
    .map((r) => toEvent(r, { wallets, shops, people, rootOf, snap }))
    .map((e, _i, all) => (e.kind === "team" && e.who === OWNER && isOurFee(e, all) ? { ...e, kind: "cashout" as const } : e))
    .sort(byTime);

  const topUp = pickTopUp(events, picked);
  return {
    root, address, username: (people.get(root) ?? people.get(address))?.username ?? null,
    wallets: wallets.size, verified: chain[1].ok.has(root.toLowerCase()), paused, balanceG: chain[0],
    topUps: sent.span.rows.filter((r) => wallets.has(r.to)).map((r) => ({ id: `${r.tx}:${r.logIndex}`, g: toG(r.wei), ts: r.ts })).reverse(),
    since: topUp && sinceTopUp(events, drops, topUp, chain[0], head.ts, playerFinds(snap, wallets)),
    events: events.reverse(), drops, from: head.ts - (head.number - span.from), at: head.ts,
  };
}

const KNOWN = new Set([DROPS, REWARD, ROUTER, UBI, AON_SEEDER, ...TEAM]);

/** The player's transfers since the top-up being judged (at least MIN_DAYS), read or topped up, and saved. */
async function readPlayer(redis: Redis, root: string, saved: Span | null, wallets: Set<string>, picked: string | null, sent: { span: Span; head: Head }): Promise<Span> {
  const { span, head } = sent;
  const got = span.rows.filter((r) => wallets.has(r.to));
  const start = got.find((r) => `${r.tx}:${r.logIndex}` === picked) ?? got.at(-1);
  const recent = blockAt(head, head.ts - (start ? MIN_DAYS : PLAIN_DAYS) * DAY);
  const from = start ? Math.min(start.block, recent) : recent;
  // A span that already reaches this far keeps its longer history.
  const next = await growSpan(saved, [...wallets], from, head, (a, b) => readTransfers([...wallets], a, b, "both", head));
  await redis.set(keys.playerMoney(root), next, { ex: KEEP_S });
  return next;
}

/** GoodDrops' 1% of a cash-out goes to the owner wallet beside it; it isn't G$ given back. */
function isOurFee(e: MoneyEvent, all: MoneyEvent[]): boolean {
  return all.some((c) => c.kind === "cashout" && c.who === ROUTER && Math.abs(c.ts - e.ts) <= 600 && e.g <= c.g * 0.02 + 0.02);
}

function toEvent(
  r: Span["rows"][number],
  c: { wallets: Set<string>; shops: Map<string, string>; people: Map<string, Profile>; rootOf: (w: string) => string; snap: BoardSnapshot },
): MoneyEvent {
  const dir = c.wallets.has(r.from) ? "out" : "in";
  const who = dir === "out" ? r.to : r.from;
  const username = (c.people.get(c.rootOf(who)) ?? c.people.get(who))?.username ?? null;
  let kind: Kind, name = username;
  if (who === DROPS) kind = dir === "out" ? "hid" : cameFromOwnDrop(r, c) ? "tookback" : "found";
  else if (who === REWARD) kind = dir === "in" ? "prize" : "team";
  else if (TEAM.has(who)) kind = dir === "in" ? "topup" : "team";
  else if (who === UBI) kind = "ubi";
  else if (who === ROUTER) kind = dir === "out" ? "cashout" : "app_in";
  else if (dir === "out" && c.shops.has(who)) { kind = "shop"; name = c.shops.get(who)!; }
  else if (AON_SEEDER && who === AON_SEEDER) { kind = dir === "out" ? "app_out" : "app_in"; name = "Always on drops"; }
  else if (username || c.snap.roots.has(who)) kind = dir === "out" ? "sent" : "received";
  else kind = dir === "out" ? "app_out" : "app_in";
  return { id: `${r.tx}:${r.logIndex}`, tx: r.tx, ts: r.ts, order: r.block * 1000 + r.logIndex, dir, kind, g: toG(r.wei), who, name };
}

/** G$ out of the drops contract is a find, unless the drop was their own. */
function cameFromOwnDrop(r: Span["rows"][number], c: { wallets: Set<string>; snap: BoardSnapshot }): boolean {
  const g = BigInt(r.wei);
  let own = false;
  for (const d of c.snap.drops) {
    if (d.amount !== g) continue;
    const by = c.wallets.has(d.dropper.toLowerCase());
    if (d.status === DROP_STATUS.Claimed && c.wallets.has(d.claimer.toLowerCase()) && Math.abs(d.claimedAt - r.ts) <= 5) return by;
    if (by && d.status === DROP_STATUS.Reclaimed) own = true;
  }
  return own;
}

async function playerDrops(redis: Redis, snap: BoardSnapshot, wallets: Set<string>, now: number): Promise<PlayerDrop[]> {
  const own = snap.drops.filter((d) => wallets.has(d.dropper.toLowerCase())).sort((a, b) => b.createdAt - a.createdAt);
  const list = own.map((d): PlayerDrop => {
    const claimed = d.status === DROP_STATUS.Claimed;
    const claimer = d.claimer.toLowerCase();
    const finder = claimed && !wallets.has(claimer) ? snap.roots.get(claimer) ?? claimer : null;
    return {
      id: d.id.toString(), g: toG(d.amount), createdAt: d.createdAt, expiry: d.expiry,
      status: finder ? "found" : claimed || d.status === DROP_STATUS.Reclaimed ? "tookback" : d.expiry <= now ? "expired" : "live",
      foundAt: finder ? d.claimedAt : null, finder, finderName: null, forOne: parseDropHint(d.hint).isPrivate,
    };
  });
  const names = await profilesOf(redis, list.slice(0, 100).flatMap((d) => (d.finder ? [d.finder] : [])));
  for (const d of list) if (d.finder) d.finderName = names.get(d.finder)?.username ?? null;
  return list;
}

function playerFinds(snap: BoardSnapshot, wallets: Set<string>): PlayerFind[] {
  return snap.drops.flatMap((d) => {
    const from = d.dropper.toLowerCase();
    if (d.status !== DROP_STATUS.Claimed || !wallets.has(d.claimer.toLowerCase()) || wallets.has(from)) return [];
    return [{ from: snap.roots.get(from) ?? from, g: toG(d.amount), at: d.claimedAt }];
  });
}

async function balance(wallets: string[]): Promise<number> {
  const got = await publicClient.multicall({
    allowFailure: false,
    contracts: wallets.map((w) => ({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf" as const, args: [w as `0x${string}`] as const })),
  });
  return toG(got.reduce<bigint>((t, b) => t + (b as bigint), 0n));
}

async function profilesOf(redis: Redis, addresses: string[]): Promise<Map<string, Profile>> {
  const ids = [...new Set(addresses.map((a) => a.toLowerCase()))];
  if (!ids.length) return new Map();
  const got = await redis.mget<(Profile | null)[]>(...ids.map((a) => `gd:profile:${a}`));
  return new Map(ids.flatMap((a, i) => (got[i]?.username ? [[a, got[i]!] as const] : [])));
}
