// Where shop cashback lives in Redis, and earning it.
//
// Who writes what:
//   offer               the API (the shop owner, or an admin)
//   item, queue, seq, month, once, mine, spot list, payment link
//                       earnCashback, when a verified payment is recorded
//   drop link (item <-> drop id), done
//                       the engine only, under its run lock, in the same write
//                       as its money records, so a cashback is never sent twice
//
// Uses the always-on Kv interface, so tests run on FakeRedis.

import type { Kv } from "@/lib/alwaysOn/store";
import {
  cashbackFor, collectWindow, itemKey, lagosDay, lagosMonth,
  type CashbackItem, type CashbackOffer,
} from "@/lib/cashback/config";

export const cbKeys = {
  offer: (spotId: string) => `gd:cb:offer:${spotId}`,
  /** Every shop with a cashback offer. */
  index: () => `gd:cb:index`,
  item: (key: string) => `gd:cb:item:${key}`,
  /** Per-shop counter for item numbers. */
  seq: (spotId: string) => `gd:cb:seq:${spotId}`,
  /** Earned, not yet sent: score = earned time, member = item key. */
  queue: () => `gd:cb:queue`,
  /** G$ promised this month (Nigeria time). */
  month: (spotId: string, month: string) => `gd:cb:month:${spotId}:${month}`,
  /** One cashback per person per shop per day. */
  once: (spotId: string, root: string, day: string) => `gd:cb:once:${spotId}:${root}:${day}`,
  /** A person's cashback: score = earned time. */
  mine: (root: string) => `gd:cb:mine:${root}`,
  /** A shop's cashback: score = earned time. */
  spot: (spotId: string) => `gd:cb:spot:${spotId}`,
  /** item key -> drop id, and back. */
  drop: (key: string) => `gd:cb:drop:${key}`,
  byDrop: (dropId: string) => `gd:cb:bydrop:${dropId}`,
  /** payment tx -> item key, so a payment recorded twice can still say what it earned. */
  byPay: (payTx: string) => `gd:cb:bypay:${payTx.toLowerCase()}`,
  /** Why an item was let go without a drop (no funds, cashback ended). */
  done: (key: string) => `gd:cb:done:${key}`,
} as const;

/** Earned items stay readable this long after they could last be collected. */
export const ITEM_KEEP_S = 120 * 86_400;
const DAY = 86_400;

export async function getOffer(kv: Kv, spotId: string): Promise<CashbackOffer | null> {
  const o = await kv.get<CashbackOffer>(cbKeys.offer(spotId));
  return o && typeof o === "object" ? o : null;
}

export async function listOffers(kv: Kv): Promise<CashbackOffer[]> {
  const ids = await kv.smembers<string[]>(cbKeys.index());
  if (!ids.length) return [];
  const rows = await kv.mget<(CashbackOffer | null)[]>(...ids.map(cbKeys.offer));
  return rows.filter((o): o is CashbackOffer => !!o && typeof o === "object").sort((a, b) => a.createdAt - b.createdAt);
}

export async function getItems(kv: Kv, keys: string[]): Promise<CashbackItem[]> {
  if (!keys.length) return [];
  const rows = await kv.mget<(CashbackItem | null)[]>(...keys.map(cbKeys.item));
  return rows.filter((x): x is CashbackItem => !!x && typeof x === "object");
}

export type EarnResult =
  | { earned: true; item: CashbackItem }
  | { earned: false; reason: "no-offer" | "too-small" | "once-a-day" | "budget" | "not-verified" | "owner" };

/**
 * Called once per newly recorded payment. `root` is the payer's verified
 * identity root, or null when they aren't verified (then nothing is earned:
 * only verified people can collect a drop).
 */
export async function earnCashback(
  kv: Kv,
  a: {
    spot: { id: string; lat: number; lng: number; ownerAddress?: string; wallet?: string };
    payer: string; root: string | null; payTx: string; paymentWei: bigint; nowS: number;
  },
): Promise<EarnResult> {
  const offer = await getOffer(kv, a.spot.id);
  if (!offer || offer.status !== "active") return { earned: false, reason: "no-offer" };
  if (!a.root) return { earned: false, reason: "not-verified" };
  const root = a.root.toLowerCase();
  const payer = a.payer.toLowerCase();
  if (root === offer.owner || payer === offer.owner || payer === a.spot.wallet?.toLowerCase() || payer === a.spot.ownerAddress?.toLowerCase()) {
    return { earned: false, reason: "owner" };
  }
  const g = cashbackFor(a.paymentWei, offer);
  if (!g) return { earned: false, reason: "too-small" };

  const day = lagosDay(a.nowS);
  if ((await kv.set(cbKeys.once(a.spot.id, root, day), a.payTx, { nx: true, ex: 2 * DAY })) === null) {
    return { earned: false, reason: "once-a-day" };
  }
  const mk = cbKeys.month(a.spot.id, lagosMonth(a.nowS));
  const promised = await kv.incrby(mk, g);
  await kv.expire(mk, 62 * DAY);
  if (promised > offer.monthlyBudgetG) {
    await kv.incrby(mk, -g);
    await kv.del(cbKeys.once(a.spot.id, root, day));
    return { earned: false, reason: "budget" };
  }

  const n = await kv.incrby(cbKeys.seq(a.spot.id), 1);
  const key = itemKey(a.spot.id, n);
  const { availableAt, expiry } = collectWindow(a.nowS);
  const item: CashbackItem = {
    key, spotId: a.spot.id, root, wallet: payer, payTx: a.payTx, paymentWei: a.paymentWei.toString(),
    amountG: g, earnedAt: a.nowS, availableAt, expiry, lat: a.spot.lat, lng: a.spot.lng,
  };
  const keep = expiry - a.nowS + ITEM_KEEP_S;
  const p = kv.pipeline();
  p.set(cbKeys.item(key), item, { ex: keep });
  p.set(cbKeys.byPay(a.payTx), { key }, { ex: keep });
  p.zadd(cbKeys.queue(), { score: a.nowS, member: key });
  p.zadd(cbKeys.mine(root), { score: a.nowS, member: key });
  p.zadd(cbKeys.spot(a.spot.id), { score: a.nowS, member: key });
  await p.exec();
  return { earned: true, item };
}

/** The cashback a payment earned, if any. */
export async function itemForPayment(kv: Kv, payTx: string): Promise<CashbackItem | null> {
  const link = await kv.get<{ key?: unknown }>(cbKeys.byPay(payTx));
  if (!link || typeof link.key !== "string") return null;
  return (await getItems(kv, [link.key]))[0] ?? null;
}

/** Where a cashback stands, from the records plus its drop's on-chain state when there is one. */
export type ItemState = "preparing" | "waiting" | "ready" | "collected" | "returned" | "not-sent";

export function itemState(
  it: CashbackItem, nowS: number,
  link: { dropId: string | null; done: string | null; chainStatus: number | null },
): ItemState {
  if (link.done) return "not-sent";
  if (!link.dropId) return nowS - it.earnedAt > 3 * DAY ? "not-sent" : "preparing";
  if (link.chainStatus === 1) return "collected";
  if (link.chainStatus === 2 || nowS >= it.expiry) return "returned";
  return nowS < it.availableAt ? "waiting" : "ready";
}

/** Read the drop links for items in one round trip. */
export async function itemLinks(kv: Kv, keys: string[]): Promise<{ dropId: string | null; done: string | null }[]> {
  if (!keys.length) return [];
  const raw = await kv.mget<(string | number | null)[]>(...keys.flatMap((k) => [cbKeys.drop(k), cbKeys.done(k)]));
  return keys.map((_, i) => ({
    dropId: raw[i * 2] === null || raw[i * 2] === undefined ? null : String(raw[i * 2]),
    done: raw[i * 2 + 1] === null || raw[i * 2 + 1] === undefined ? null : String(raw[i * 2 + 1]),
  }));
}
