// Server only. Add money (naira in) with GoodCash: quotes, status reads and our
// own record of each person's top-ups, all with our secret key.
//
// Every status we keep comes from GoodCash's server (a signed webhook, or a read
// with our secret key), never from a browser. A browser only tells us an id to
// look up, and we keep it only when GoodCash says it belongs to that wallet.
// Nothing is credited by us: GoodCash delivers the G$ straight to the wallet.

import { gc, gcConfig, type GcResult, type Store } from "@/lib/goodcashServer";
import {
  isFinalTopUp, keyMode, parseTopUpQuote, partnerRefFor, toTopUpView, topUpKey, validNaira,
  type TopUpAsset, type TopUpQuote, type TopUpView,
} from "@/lib/topup";

const K = {
  rec: (id: string) => `gd:topup:r:${id}`,                         // JSON TopUpRecord
  byWallet: (w: string) => `gd:topup:w:${w.toLowerCase()}`,          // list of ids, newest first
  listed: (id: string) => `gd:topup:listed:${id}`,                  // NX: already in its wallet's list
  counted: (id: string) => `gd:topup:counted:${id}`,                // NX: counted in the totals
  totals: () => `gd:topup:totals`,                                   // hash count, naira
  people: () => `gd:topup:people`,                                   // set of wallets that added money
  log: () => `gd:topup:log`,                                         // list of delivered TopUpRecord, newest first
};

export interface TopUpRecord extends TopUpView { wallet: string; checkedAt: number }

interface RawTopUp { id?: string; wallet?: string; partnerRef?: string | null; mode?: string }

const YEAR = 400 * 86_400;

// ── Quotes ────────────────────────────────────────────────────────────────────

const quoteCache = new Map<string, { at: number; q: TopUpQuote }>();
const QUOTE_TTL_MS = 15_000; // GoodCash's quotes hold for about 30 s

/** GoodCash's price for this much naira. Cached briefly per amount, so typing doesn't hammer them. */
export async function quoteTopUp(amountNaira: number, asset: TopUpAsset): Promise<GcResult<TopUpQuote>> {
  if (!validNaira(amountNaira)) {
    return { ok: false, error: { code: "invalid_request", message: "Choose an amount between ₦1,000 and ₦2,000,000.", status: 400 } };
  }
  const key = `${gcConfig()?.mode}:${asset}:${amountNaira}`;
  const hit = quoteCache.get(key);
  if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return { ok: true, data: hit.q, status: 200 };
  const r = await gc<unknown>(`/v1/topup/quote?amountNaira=${amountNaira}&asset=${asset}`, { timeoutMs: 10_000 });
  if (!r.ok) return r;
  const q = parseTopUpQuote(r.data);
  if (!q) return { ok: false, error: { code: "unavailable", message: "Couldn't get today's price. Try again in a moment.", status: 503 } };
  if (quoteCache.size > 500) quoteCache.clear();
  quoteCache.set(key, { at: Date.now(), q });
  return { ok: true, data: q, status: 200 };
}

// ── GoodCash's naira-per-dollar rate (for typing the amount in dollars) ──────

const RATE_TTL_MS = 5 * 60_000;
let rateCache: { at: number; rate: number } | null = null;

/** GoodCash's own naira per dollar, read from a withdrawal price (the only place
 *  their API gives it), cached for 5 minutes. Null when it can't be read. */
export async function nairaPerDollar(): Promise<number | null> {
  if (rateCache && Date.now() - rateCache.at < RATE_TTL_MS) return rateCache.rate;
  const r = await gc<{ nairaPerDollar?: unknown }>("/v1/quote?amountG=100000", { timeoutMs: 8_000 });
  const rate = r.ok ? Number(r.data?.nairaPerDollar) : NaN;
  if (!(rate > 100 && rate < 100_000)) return rateCache?.rate ?? null; // keep the last good one
  rateCache = { at: Date.now(), rate };
  return rate;
}

// ── Records ───────────────────────────────────────────────────────────────────

async function getRecord(s: Store, id: string): Promise<TopUpRecord | null> {
  const raw = await s.get(K.rec(id));
  try { return raw ? (JSON.parse(raw) as TopUpRecord) : null; } catch { return null; }
}

/** True when GoodCash's object is this wallet's, made through GoodDrops. */
function belongsTo(raw: RawTopUp, wallet: string): boolean {
  const w = wallet.toLowerCase();
  if ((raw.wallet ?? "").toLowerCase() !== w) return false;
  // Our reference when we set one; GoodCash may leave it empty on older orders.
  return !raw.partnerRef || raw.partnerRef === partnerRefFor(w);
}

/** Save GoodCash's view of a top-up for its wallet, and count it once when delivered. */
async function save(s: Store, raw: RawTopUp, wallet: string): Promise<TopUpRecord | null> {
  const v = toTopUpView(raw);
  if (!v) return null;
  const rec: TopUpRecord = { ...v, wallet: wallet.toLowerCase(), checkedAt: Date.now() };
  await s.set(K.rec(v.id), JSON.stringify(rec), { ex: YEAR });
  if (await s.set(K.listed(v.id), "1", { nx: true, ex: YEAR })) await s.lpush(K.byWallet(wallet), v.id, 50);
  if (v.status === "delivered" && (await s.set(K.counted(v.id), "1", { nx: true, ex: YEAR }))) {
    await s.hincrby(K.totals(), "count", 1);
    await s.hincrby(K.totals(), "naira", v.amountNaira);
    await s.sadd(K.people(), rec.wallet);
    await s.lpush(K.log(), JSON.stringify(rec), 2000);
  }
  return rec;
}

/**
 * A browser says "this top-up is mine": read it from GoodCash and keep it only
 * when it really is this wallet's. Returns what to show, or null.
 */
export async function trackTopUp(s: Store, id: string, wallet: string): Promise<TopUpRecord | null> {
  const known = await getRecord(s, id);
  if (known) return known.wallet === wallet.toLowerCase() ? known : null;
  const r = await gc<RawTopUp>(`/v1/topups/${id}`);
  if (!r.ok || !belongsTo(r.data, wallet)) return null;
  return save(s, r.data, wallet);
}

/** From a verified webhook: keep GoodCash's latest word on one of our top-ups. */
export async function syncTopUp(s: Store, raw: RawTopUp): Promise<TopUpRecord | null> {
  if (!raw?.id || !raw.wallet) return null;
  const known = await getRecord(s, raw.id);
  // Ours only if we already follow it (same wallet) or it carries our reference.
  if (known ? known.wallet !== raw.wallet.toLowerCase() : raw.partnerRef !== partnerRefFor(raw.wallet)) return null;
  return save(s, raw, raw.wallet);
}

const REFRESH_AFTER_MS = 20_000;

/**
 * A wallet's recent top-ups, newest first. Unfinished ones not checked for a
 * while are read again from GoodCash, so a late webhook never leaves the
 * screen stuck.
 */
export async function listTopUps(s: Store, wallet: string, n = 10): Promise<TopUpView[]> {
  const ids = await s.lrange(K.byWallet(wallet), n);
  const recs = (await Promise.all(ids.map((id) => getRecord(s, id)))).filter((r): r is TopUpRecord => !!r);
  const stale = recs.filter((r) => !isFinalTopUp(r.status) && Date.now() - r.checkedAt > REFRESH_AFTER_MS).slice(0, 3);
  await Promise.all(stale.map(async (r) => {
    const fresh = await gc<RawTopUp>(`/v1/topups/${r.id}`, { timeoutMs: 6_000 });
    if (fresh.ok && belongsTo(fresh.data, wallet)) {
      const saved = await save(s, fresh.data, wallet);
      if (saved) Object.assign(r, saved);
    } else {
      r.checkedAt = Date.now(); // don't ask again on every poll when GoodCash is slow
    }
  }));
  return recs.map(({ id, status, amountNaira, asset, txHash, createdAt, deliveredAt }) => ({ id, status, amountNaira, asset, txHash, createdAt, deliveredAt }));
}

export interface TopUpTotals { count: number; naira: number; people: number; recent: TopUpRecord[] }

/** For the admin page: delivered top-ups, the naira that came in, how many people, and the latest ones. */
export async function topUpTotals(s: Store, recentN = 50): Promise<TopUpTotals> {
  const [h, people, raw] = await Promise.all([s.hgetall(K.totals()), s.scard(K.people()), s.lrange(K.log(), recentN)]);
  const recent = raw.flatMap((r) => { try { return [JSON.parse(r) as TopUpRecord]; } catch { return []; } });
  return { count: Number(h.count ?? 0), naira: Number(h.naira ?? 0), people, recent };
}

/**
 * Add money is on when the publishable key is set and is the same mode (live or
 * test) as our secret key, and cash out itself is available.
 */
export function topUpEnabled(): boolean {
  const pk = topUpKey();
  const cfg = gcConfig();
  if (!pk || !cfg) return false;
  if (keyMode(pk) !== cfg.mode) return false;
  return cfg.mode === "live" || process.env.GOODCASH_SHOW_TEST === "1";
}
