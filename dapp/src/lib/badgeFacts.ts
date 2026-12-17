// Server-only. Everything the badge rules need beyond the on-chain drops:
// events (lib/badgeEvents), shops, referrals and sponsored campaigns.
//
// Each group loads on its own and fails on its own: a group that can't be read
// is left out, and its badges simply wait (no progress shown, nothing awarded,
// nothing taken away). Groups only hit Redis when the person could have
// anything there, so a plain hunter costs a handful of reads.

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { resolveRoots } from "@/lib/roots";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { eventIdOf } from "@/lib/events";
import { dropsByEvent, getEvents } from "@/lib/eventStore";
import { eventBadgeFacts } from "@/lib/badgeEvents";
import { ensurePayerIndex, readSpotPayments } from "@/lib/spotPaymentStore";
import { referrerStats } from "@/lib/referralLedger";
import { aonKeys, getTotals, type Kv } from "@/lib/alwaysOn/store";
import { AON_SEEDER } from "@/lib/alwaysOn/address";
import type { BadgeInputs, CommunityFacts, EventFacts, ShopFacts } from "@/lib/badges";
import type { Drop } from "@/types";

const ZERO = "0x0000000000000000000000000000000000000000";
/** Owners with more shops than this are judged on their first ones (keeps a read bounded). */
const MAX_OWNED_SHOPS = 20;
const MAX_WALLETS = 20;

/** Where a wallet paid, from the payer index ("spotId|day" entries), shops they own left out. */
export function shopBadgeFacts(
  entries: string[],
  owned: Set<string>,
  ownedShops: { payments: number; customers: number }[],
): ShopFacts {
  const days = new Map<string, Set<string>>();
  for (const e of entries) {
    const bar = e.lastIndexOf("|");
    if (bar <= 0) continue;
    const spot = e.slice(0, bar), day = e.slice(bar + 1);
    if (owned.has(spot)) continue;
    const set = days.get(spot) ?? new Set<string>();
    set.add(day);
    days.set(spot, set);
  }
  return {
    paidShops: days.size,
    bestShopDays: Math.max(0, ...[...days.values()].map((s) => s.size)),
    ownedPayments: Math.max(0, ...ownedShops.map((s) => s.payments)),
    ownedCustomers: Math.max(0, ...ownedShops.map((s) => s.customers)),
  };
}

/** The person's wallets we know of: the one asked about, plus every wallet their drops came from or went to. */
export function walletsOf(address: string, claimed: Drop[], created: Drop[]): string[] {
  const out = new Set<string>([address.toLowerCase()]);
  for (const d of created) out.add(d.dropper.toLowerCase());
  for (const d of claimed) if (d.claimer && d.claimer.toLowerCase() !== ZERO) out.add(d.claimer.toLowerCase());
  return [...out].slice(0, MAX_WALLETS);
}

async function loadEvents(redis: Redis, root: string, wallets: string[], claimed: Drop[], now: number): Promise<EventFacts> {
  const p = redis.pipeline();
  for (const w of wallets) p.smembers(keys.eventsByHost(w));
  const hostIds = ((await p.exec()) as unknown[]).flatMap((r) => (Array.isArray(r) ? r.map(String) : []));
  const ids = new Set(hostIds);
  for (const d of claimed) { const id = eventIdOf(d.hint); if (id) ids.add(id); }
  if (ids.size === 0) return { hosted: [], attended: 0, firstFinds: 0 };

  const [events, grouped] = await Promise.all([getEvents(redis, [...ids]), dropsByEvent()]);
  const people = new Set<string>();
  for (const e of events) {
    for (const h of [e.organizer, ...e.cohosts]) people.add(h.toLowerCase());
    for (const d of grouped.get(e.id) ?? []) if (d.claimer && d.claimer.toLowerCase() !== ZERO) people.add(d.claimer.toLowerCase());
  }
  const roots = await resolveRoots([...people]);
  const rootOf = (w: string) => roots.get(w.toLowerCase()) ?? w.toLowerCase();
  return eventBadgeFacts({ root, events, dropsByEvent: grouped, rootOf, now });
}

async function loadShops(redis: Redis, root: string, wallets: string[]): Promise<ShopFacts> {
  await ensurePayerIndex(redis);
  const p = redis.pipeline();
  for (const w of wallets) p.zrange(keys.spotPayer(w), 0, -1);
  for (const w of wallets) p.lrange(keys.spotsByOwner(w), 0, 199); // a list, not a set
  const res = (await p.exec()) as unknown[];
  const list = (r: unknown) => (Array.isArray(r) ? r.map(String) : []);
  const entries = res.slice(0, wallets.length).flatMap(list);
  const owned = new Set(res.slice(wallets.length).flatMap(list));

  const ownedShops = await Promise.all([...owned].slice(0, MAX_OWNED_SHOPS).map(async (id) => {
    const { payments, count } = await readSpotPayments(redis, id, 500);
    const payerRoots = await resolveRoots([...new Set(payments.map((x) => x.payer.toLowerCase()))]);
    const customers = new Set([...payerRoots.values()].filter((r) => r !== root));
    return { payments: count, customers: customers.size };
  }));
  return shopBadgeFacts(entries, owned, ownedShops);
}

async function loadCommunity(redis: Redis, address: string, wallets: string[]): Promise<CommunityFacts> {
  const kv = redis as unknown as Kv;
  const p = redis.pipeline();
  for (const w of wallets) p.smembers(aonKeys.byOwner(w));
  const [refs, owned] = await Promise.all([
    referrerStats(redis, address, { resolveRoot: resolveIdentityRoot }),
    p.exec() as Promise<unknown[]>,
  ]);
  const campaigns = [...new Set(owned.flatMap((r) => (Array.isArray(r) ? r.map(String) : [])))];
  const totals = await Promise.all(campaigns.map((id) => getTotals(kv, id)));
  return { referrals: refs.count, sponsored: totals.filter((t) => t.claimed > 0n).length };
}

const settle = <T,>(label: string, p: Promise<T>): Promise<T | undefined> =>
  p.catch((e) => { console.error(`[badges/facts:${label}]`, (e as Error).message); return undefined; });

/** Everything beyond the drops, each group independently (undefined when it couldn't be read). */
export async function loadBadgeFacts(
  redis: Redis,
  a: { address: string; root: string; claimed: Drop[]; created: Drop[]; now: number },
): Promise<Pick<BadgeInputs, "events" | "shops" | "community" | "seeder">> {
  const root = a.root.toLowerCase();
  const wallets = walletsOf(a.address, a.claimed, a.created);
  const [events, shops, community] = await Promise.all([
    settle("events", loadEvents(redis, root, wallets, a.claimed, a.now)),
    settle("shops", loadShops(redis, root, wallets)),
    settle("community", loadCommunity(redis, a.address, wallets)),
  ]);
  return { events, shops, community, seeder: AON_SEEDER || undefined };
}
