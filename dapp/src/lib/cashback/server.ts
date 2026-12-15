// Server-only wiring for shop cashback: earning it when a payment is recorded,
// and the views the merchant page, the shop sheet and the admin read.

import type { Redis } from "@upstash/redis";
import type { Kv } from "@/lib/alwaysOn/store";
import { aonKeys, getTotals, readLog } from "@/lib/alwaysOn/store";
import { committed, held, toG } from "@/lib/alwaysOn/ledger";
import { isVerifiedHuman, resolveIdentityRoot } from "@/lib/identityRoot";
import { publicClient } from "@/lib/publicClient";
import { GOOD_DROPS_ABI, GOOD_DROPS_ADDRESS } from "@/lib/contracts";
import { accountId, lagosMonth, type CashbackItem, type CashbackOffer, type CashbackSettings } from "@/lib/cashback/config";
import { cbKeys, earnCashback, getItems, getOffer, itemForPayment, itemLinks, itemState, type EarnResult, type ItemState } from "@/lib/cashback/store";
import type { Spot, SpotPayment } from "@/types";
import { isSpotActive } from "@/lib/spotStatus";

/**
 * After a payment is recorded for the first time. Never throws: cashback is a
 * bonus on top of a payment that already happened.
 */
export async function cashbackAfterPayment(redis: Redis, spot: Spot, payment: SpotPayment): Promise<EarnResult | null> {
  try {
    // A shop that isn't live (paused, suspended) doesn't promise new cashback.
    if (!isSpotActive(spot)) return null;
    const kv = redis as unknown as Kv;
    const offer = await getOffer(kv, spot.id);
    if (!offer || offer.status !== "active") return null;
    const verified = await isVerifiedHuman(payment.payer);
    const root = verified ? (await resolveIdentityRoot(payment.payer)).toLowerCase() : null;
    return await earnCashback(kv, {
      spot: { id: spot.id, lat: spot.lat, lng: spot.lng, ownerAddress: spot.ownerAddress, wallet: spot.wallet },
      payer: payment.payer, root, payTx: payment.tx, paymentWei: BigInt(payment.amount),
      nowS: Math.floor(Date.now() / 1000),
    });
  } catch (e) {
    console.error("[cashback/earn]", (e as Error).message);
    return null;
  }
}

/** What a payment earned, as the customer's receipt shows it. */
export type ReceiptCashback =
  | { amountG: number; availableAt: number; expiry: number }
  | { amountG: 0; reason: Extract<EarnResult, { earned: false }>["reason"] };

export function receiptCashback(r: EarnResult | null): ReceiptCashback | null {
  if (!r) return null;
  return r.earned
    ? { amountG: r.item.amountG, availableAt: r.item.availableAt, expiry: r.item.expiry }
    : { amountG: 0, reason: r.reason };
}

/** For a payment already recorded (often by the shop's till first): what it earned, if anything. */
export async function cashbackForPayment(redis: Redis, payTx: string): Promise<ReceiptCashback | null> {
  try {
    const item = await itemForPayment(redis as unknown as Kv, payTx);
    return item ? receiptCashback({ earned: true, item }) : null;
  } catch {
    return null;
  }
}

/** One cashback as its customer sees it. No addresses. */
export interface MyCashback {
  key: string;
  spotId: string;
  amountG: number;
  earnedAt: number;
  availableAt: number;
  expiry: number;
  state: ItemState;
  dropId: string | null;
}

/** Each drop's on-chain status (0 live, 1 collected, 2 taken back), read in batches. */
async function chainStatuses(dropIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < dropIds.length; i += 100) {
    const chunk = dropIds.slice(i, i + 100);
    try {
      const res = await publicClient.multicall({
        contracts: chunk.map((id) => ({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, functionName: "getDrop", args: [BigInt(id)] })),
      });
      res.forEach((r, j) => {
        if (r.status === "success") out.set(chunk[j], Number((r.result as unknown as { status: number }).status));
      });
    } catch { /* states fall back to the records */ }
  }
  return out;
}

function toMine(items: CashbackItem[], links: { dropId: string | null; done: string | null }[], st: Map<string, number>, nowS: number): MyCashback[] {
  return items.map((it, i) => {
    const l = links[i];
    const chainStatus = l.dropId ? st.get(l.dropId) ?? 0 : null;
    return {
      key: it.key, spotId: it.spotId, amountG: it.amountG, earnedAt: it.earnedAt,
      availableAt: it.availableAt, expiry: it.expiry, dropId: l.dropId,
      state: itemState(it, nowS, { ...l, chainStatus }),
    };
  });
}

/** A person's recent cashback (by identity root), newest first, optionally for one shop. */
export async function cashbackFor(redis: Redis, root: string, spotId?: string, limit = 20): Promise<MyCashback[]> {
  const kv = redis as unknown as Kv;
  const keys = (await kv.zrange<string[]>(cbKeys.mine(root.toLowerCase()), 0, -1, { rev: true }))
    .filter((k) => !spotId || k.startsWith(`${spotId}.`))
    .slice(0, limit);
  const items = await getItems(kv, keys);
  const links = await itemLinks(kv, items.map((i) => i.key));
  const st = await chainStatuses(links.map((l) => l.dropId).filter((x): x is string => !!x));
  return toMine(items, links, st, Math.floor(Date.now() / 1000));
}

/** What the shop owner sees about their cashback. Counts and totals only. */
export interface CashbackView {
  offer: (CashbackSettings & { status: CashbackOffer["status"]; pausedBy?: "owner" | "admin" }) | null;
  /** G$ promised this month, and the month's budget. */
  monthG: number;
  earned: number;
  collected: number;
  collectedG: number;
  waiting: number;
  waitingG: number;
  returned: number;
  notSent: number;
  /** Customers who came back and collected. */
  cameBack: number;
  /** G$ the engine holds for this shop (from uncollected cashback, reused first). */
  heldG: number;
  /** What the engine last did for this shop. */
  plan: string | null;
  recent: { amountG: number; earnedAt: number; state: ItemState }[];
}

export async function cashbackView(redis: Redis, spotId: string): Promise<CashbackView> {
  const kv = redis as unknown as Kv;
  const nowS = Math.floor(Date.now() / 1000);
  const [offer, month, keys, totals, health] = await Promise.all([
    getOffer(kv, spotId),
    kv.get<number | string>(cbKeys.month(spotId, lagosMonth(nowS))),
    kv.zrange<string[]>(cbKeys.spot(spotId), 0, 499, { rev: true }),
    getTotals(kv, accountId(spotId)),
    kv.get<{ campaigns?: Record<string, { plan: string }> }>(aonKeys.health()),
  ]);
  const items = await getItems(kv, keys);
  const links = await itemLinks(kv, items.map((i) => i.key));
  const st = await chainStatuses(links.map((l) => l.dropId).filter((x): x is string => !!x));
  const mine = toMine(items, links, st, nowS);
  const by = (s: ItemState[]) => mine.filter((m) => s.includes(m.state));
  const collected = by(["collected"]);
  const waiting = by(["preparing", "waiting", "ready"]);
  return {
    offer: offer ? { percent: offer.percent, capG: offer.capG, minPaymentG: offer.minPaymentG, monthlyBudgetG: offer.monthlyBudgetG, status: offer.status, ...(offer.pausedBy ? { pausedBy: offer.pausedBy } : {}) } : null,
    monthG: Number(month ?? 0) || 0,
    earned: mine.length,
    collected: collected.length,
    collectedG: collected.reduce((s, m) => s + m.amountG, 0),
    waiting: waiting.length,
    waitingG: waiting.reduce((s, m) => s + m.amountG, 0),
    returned: by(["returned"]).length,
    notSent: by(["not-sent"]).length,
    cameBack: new Set(items.filter((_, i) => mine[i].state === "collected").map((it) => it.root)).size,
    heldG: toG(held(totals)),
    plan: health?.campaigns?.[accountId(spotId)]?.plan ?? null,
    recent: mine.slice(0, 10).map((m) => ({ amountG: m.amountG, earnedAt: m.earnedAt, state: m.state })),
  };
}

/** For the admin: every offer with its money position. */
export async function adminCashbackRows(redis: Redis, offers: CashbackOffer[]) {
  const kv = redis as unknown as Kv;
  return Promise.all(offers.map(async (o) => {
    const t = await getTotals(kv, accountId(o.spotId));
    const log = await readLog(kv, accountId(o.spotId), 5);
    return {
      spotId: o.spotId, shopName: o.shopName ?? o.spotId, status: o.status, pausedBy: o.pausedBy ?? null,
      percent: o.percent, capG: o.capG, monthlyBudgetG: o.monthlyBudgetG,
      paidOutG: toG(t.claimed), liveG: toG(committed(t) - t.claimed), heldG: toG(held(t)),
      lastAt: log[0]?.at ?? null,
    };
  }));
}
