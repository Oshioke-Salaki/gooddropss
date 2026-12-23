// Server only. Withdrawals the bank couldn't take, and sending them again.
//
// GoodCash's own app has "Send to my bank again" (POST /orders/:id/resend): it
// checks the payout partner's record (came back, to this wallet), makes a new
// payout order for at most what came back, and we hand the player the one
// payment that settles it. Our order ids are the same ids it looks up. There's
// no version of this for partners yet, so it's called without our key.
//
// Never paid twice: a payment already on the blockchain for the newest order
// counts as "moving", whatever GoodCash says, and no new order is made then.

import { decodeFunctionData, parseAbiItem, type Address } from "viem";
import { publicClient } from "@/lib/publicClient";
import {
  banks, clearReturned, countPaid, gc, gcConfig, getOrder, returnedOrders, store, withPersonLock,
  type OrderRecord, type Store,
} from "@/lib/goodcashServer";
import type { Quote } from "@/lib/goodcash";
import { classify, type InnerCall } from "@/lib/sponsorPolicy";
import {
  USDT, USDT_ABI, estimateNaira, microFrom, resendProblem, resendStatus,
  type ResendOrder, type ResendStatus, type ReturnedView,
} from "@/lib/resend";
import { memo } from "@/lib/serverCache";

const API = "https://api.goodcash.xyz";
const BUSY = "Withdrawals are busy right now. Your money is safe. Please try again in a moment.";
const KEEP_S = 400 * 86_400;
const DAY_MS = 86_400_000;
/** Notes older than this are dropped once there's nothing left to send. */
const GIVE_UP_MS = DAY_MS;

const K = {
  /** The newest payment made from a returned withdrawal: JSON Again. */
  again: (rootId: string) => `gd:cashout:again:${rootId}`,
  /** Which wallet may pay this address, and exactly how much: JSON Payment. */
  payTo: (address: string) => `gd:cashout:payto:${address.toLowerCase()}`,
};

/** ResendOrder, plus where the blockchain was when it was made. */
interface Again extends ResendOrder { wallet: string; block: number; status?: ResendStatus }
interface Payment { wallet: string; amountMicro: string }

const parse = <T>(raw: string | null): T | null => { try { return raw ? (JSON.parse(raw) as T) : null; } catch { return null; } };

// ── GoodCash ──────────────────────────────────────────────────────────────────

interface Info { canResend?: boolean; reason?: string; available?: string; resentOrderId?: string; bank?: Masked }
interface Masked { institutionName?: string; last4?: string; accountName?: string }
interface Made { orderId?: string; receiveAddress?: string; payAmountAtomic?: string; expectedNaira?: string | number; amount?: string; rate?: string; validUntil?: string; network?: string; currency?: string; bank?: Masked }

async function call<T>(path: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; status: number; reason?: string; error?: string }> {
  try {
    const res = await fetch(`${API}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(body === undefined ? 10_000 : 25_000),
      cache: "no-store",
    });
    const j = await res.json().catch(() => null);
    if (res.ok && j) return { ok: true, data: j as T };
    console.warn(`[resend] ${path.replace(/\?.*/, "")} ${res.status} ${j?.reason ?? ""}`);
    return { ok: false, status: res.status, reason: j?.reason, error: typeof j?.error === "string" ? j.error : undefined };
  } catch (e) {
    console.warn("[resend] unreachable", e instanceof Error ? e.message : e);
    return { ok: false, status: 503 };
  }
}

const info = (id: string, wallet: string) => call<Info>(`/orders/${id}/resend?wallet=${wallet}`);

const PAID = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
/** Has this wallet's payment for the order reached the blockchain? Throws if we can't tell. */
async function paymentSeen(a: Again): Promise<boolean> {
  const latest = Number(await publicClient.getBlockNumber());
  // Orders close within the hour; a payment can't come long after.
  const logs = await publicClient.getLogs({
    address: USDT, event: PAID, args: { from: a.wallet as Address, to: a.payTo as Address },
    fromBlock: BigInt(a.block), toBlock: BigInt(Math.min(latest, a.block + 4_900)),
  });
  return logs.length > 0;
}

/** Where the newest payment stands. Counts it in the central total the first time it's paid. */
async function settle(s: Store, rootId: string, a: Again): Promise<ResendStatus> {
  if (a.status === "paid" || a.status === "refunded") return a.status;
  const [r, seen] = await Promise.all([call<{ status?: string }>(`/orders/${a.id}`), paymentSeen(a)]);
  if (!r.ok && !seen) throw new Error("status unavailable");
  const status = resendStatus(r.ok ? r.data.status : null, seen);
  if (status === "paid" || status === "refunded") {
    await s.set(K.again(rootId), JSON.stringify({ ...a, status } satisfies Again), { ex: KEEP_S });
    if (status === "paid") {
      const o = await getOrder(s, rootId);
      if (o) await countPaid(s, o, { id: o.id, mode: "live", status: "paid", wallet: o.wallet, amountG: o.amountG, receive: { naira: a.naira }, createdAt: o.createdAt });
      await clearReturned(s, a.wallet, rootId);
    }
  }
  return status;
}

const latestAgain = async (s: Store, rootId: string) => parse<Again>(await s.get(K.again(rootId)));

// ── What the app asks ─────────────────────────────────────────────────────────

const rate = () => memo("resend:rate", 5 * 60_000, async () => {
  const q = await gc<Quote>("/v1/quote?amountG=100000");
  if (!q.ok) throw new Error("no rate");
  return q.data.nairaPerDollar;
});

/** GoodCash sometimes names a bank by its code ("OPAYNGPC"): show the name people know. */
async function bankLabel(said: string | undefined): Promise<string> {
  if (!said) return "your bank";
  const list = await banks().catch(() => null);
  return (list?.ok ? list.data.find((b) => b.code === said)?.name : undefined) ?? said;
}

/** This wallet's withdrawals still to be finished. One small read when there are none. */
export async function returnedFor(wallet: string): Promise<ReturnedView[]> {
  const s = store();
  if (!s || gcConfig()?.mode !== "live") return [];
  const w = wallet.toLowerCase();
  const notes = Object.entries(await returnedOrders(s, w)).slice(0, 3);
  const views = await Promise.all(notes.map(([id, at]) => one(s, w, id, Number(at)).catch((e) => {
    console.warn("[resend] skipped", id, e instanceof Error ? e.message : e);
    return null;
  })));
  return views.filter((v): v is ReturnedView => !!v);
}

async function one(s: Store, wallet: string, id: string, notedAt: number): Promise<ReturnedView | null> {
  const a = await latestAgain(s, id);
  if (a) {
    const st = await settle(s, id, a);
    if (st === "paid") return null;
    if (st === "processing") return { id, state: "moving", naira: a.naira, maxMicro: a.amountMicro, bankName: a.bankName, accountLast4: a.accountLast4, accountName: a.accountName };
  }
  const i = await info(id, wallet);
  if (!i.ok) return null;
  if (!i.data.canResend) {
    // Moved elsewhere, too small, or finished in GoodCash's own app. Give the
    // blockchain a day to catch up before we stop asking.
    if (["moved", "too_small", "already_sent"].includes(i.data.reason ?? "") && Date.now() - notedAt > GIVE_UP_MS) await clearReturned(s, wallet, id);
    return null;
  }
  const max = microFrom(i.data.available);
  const naira = estimateNaira(max, await rate());
  if (naira <= 0) return null;
  return {
    id, state: "waiting", naira, maxMicro: max.toString(),
    bankName: await bankLabel(i.data.bank?.institutionName), accountLast4: i.data.bank?.last4 ?? "", accountName: i.data.bank?.accountName ?? "",
  };
}

export type Refusal = { ok: false; status: number; code: string; error: string };
const no = (status: number, code: string, error: string): Refusal => ({ ok: false, status, code, error });

/** The most that can have come back, from our own record of what was sent. Null if we never knew the rate. */
function mostItCouldBe(o: OrderRecord): bigint | null {
  if (!(o.naira > 0) || !(o.nairaPerDollar > 0)) return null;
  return BigInt(Math.ceil((o.naira / o.nairaPerDollar) * 1.1 * 1e6));
}

/** Make the payment that finishes a returned withdrawal. Leave `recipient` out to use the same bank. */
export async function sendAgain(o: OrderRecord, recipient?: { bankCode: string; accountNumber: string; accountName: string }): Promise<{ ok: true; order: ResendOrder } | Refusal> {
  const s = store();
  if (!s || gcConfig()?.mode !== "live") return no(503, "unavailable", BUSY);
  const made = await withPersonLock(s, o.root, async () => {
    const before = await latestAgain(s, o.id);
    if (before) {
      let st: ResendStatus;
      try { st = await settle(s, o.id, before); } catch { return no(503, "unavailable", BUSY); }
      if (st === "paid") return no(409, "paid", "This withdrawal has already been paid to your bank.");
      if (st === "processing") return no(409, "moving", "This money is already on its way to your bank.");
    }
    const [i, block] = await Promise.all([
      info(o.id, o.wallet), publicClient.getBlockNumber().catch(() => null),
    ]);
    if (!i.ok || block === null) return no(503, "unavailable", BUSY);
    if (!i.data.canResend) {
      return i.data.reason === "already_sent" ? no(409, "moving", "This money is already on its way to your bank.")
        : no(409, i.data.reason ?? "unavailable", "There's nothing left to send for this withdrawal.");
    }
    const r = await call<Made>(`/orders/${o.id}/resend`, {
      wallet: o.wallet, // no feePercent: GoodCash agreed to charge nothing the second time (24 Dec 2026)
      ...(recipient ? { recipient: { institution: recipient.bankCode, accountIdentifier: recipient.accountNumber, accountName: recipient.accountName } } : {}),
    });
    if (!r.ok) {
      if (r.reason === "already_sent") return no(409, "moving", "This money is already on its way to your bank.");
      return no(r.status >= 500 ? 503 : r.status, r.reason ?? "unavailable", r.error && r.status < 500 ? r.error : BUSY);
    }
    const m = r.data;
    const naira = Number(m.expectedNaira) || Number(m.amount) * Number(m.rate);
    const order: ResendOrder = {
      id: String(m.orderId ?? ""), payTo: String(m.receiveAddress ?? ""), amountMicro: String(m.payAmountAtomic ?? ""),
      naira: Number.isFinite(naira) ? naira : 0, validUntil: String(m.validUntil ?? ""),
      bankName: await bankLabel(m.bank?.institutionName), accountLast4: m.bank?.last4 ?? "", accountName: m.bank?.accountName ?? "",
    };
    const available = microFrom(i.data.available), most = mostItCouldBe(o);
    const bad = !order.id || order.naira <= 0 ? "shape" : resendProblem(order, o.wallet, most !== null && most < available ? most : available);
    if (bad) {
      console.error(`[resend] refused GoodCash's order for ${o.id}: ${bad}`);
      return no(502, "unsafe", "Something didn't look right, so we stopped it. Nothing was sent. Please try again later.");
    }
    const until = Math.max(600, Math.ceil((Date.parse(order.validUntil) - Date.now()) / 1000));
    await s.set(K.payTo(order.payTo), JSON.stringify({ wallet: o.wallet, amountMicro: order.amountMicro } satisfies Payment), { ex: until });
    await s.set(K.again(o.id), JSON.stringify({ ...order, wallet: o.wallet, block: Number(block) } satisfies Again), { ex: KEEP_S });
    return { ok: true as const, order };
  });
  return made === "busy" ? no(409, "busy", "This is already being set up. Give it a few seconds.") : made;
}

/** Follow the newest payment. Null when there's nothing to follow. */
export async function followAgain(rootId: string): Promise<{ status: ResendStatus; naira: number; bankName: string; accountLast4: string } | null> {
  const s = store();
  const a = s ? await latestAgain(s, rootId) : null;
  if (!s || !a) return null;
  return { status: await settle(s, rootId, a), naira: a.naira, bankName: a.bankName, accountLast4: a.accountLast4 };
}

/** For the list of recent withdrawals: how a returned one ended, from our record only. */
export async function againOnRecord(rootId: string): Promise<{ paid: boolean; naira: number } | null> {
  const s = store();
  const a = s ? await latestAgain(s, rootId) : null;
  return a ? { paid: a.status === "paid", naira: a.naira } : null;
}

/**
 * We pay the network cost of a dollar transfer only when it is exactly one we
 * set up: this wallet, this address, this amount. Everything else is refused.
 */
export async function resendPaymentsOk(calls: InnerCall[], sender: string): Promise<boolean> {
  const s = store();
  if (!s) return false;
  const mine = calls.filter((c) => classify(c) === "resend");
  if (mine.length !== 1) return false;
  const [to, amount] = decodeFunctionData({ abi: USDT_ABI, data: mine[0].data }).args as readonly [string, bigint];
  const p = parse<Payment>(await s.get(K.payTo(to)));
  return !!p && p.wallet.toLowerCase() === sender.toLowerCase() && p.amountMicro === amount.toString();
}
