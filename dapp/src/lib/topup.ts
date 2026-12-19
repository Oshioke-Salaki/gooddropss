// Add money: naira from the person's own bank to G$ (or CELO) in their own
// wallet, through GoodCash. Shared by the browser and the server; no secrets.
//
// How it works: GoodCash's own panel (pay.goodcash.xyz, shown inside our sheet)
// takes the bank transfer and the payer's ID details. We never see those. We
// pass the wallet the person is signed in with, so the G$ lands there by
// itself: nothing to connect, nothing to sign. We only follow the order's
// progress: quotes, statuses and signed webhooks.

export type TopUpAsset = "g" | "celo";
export type TopUpStatus = "awaiting_payment" | "paid_in" | "delivered" | "failed" | "expired";

/** GoodCash's limits for one top-up (openapi: amountNaira 1,000 to 2,000,000). */
export const MIN_NAIRA = 1_000;
export const MAX_NAIRA = 2_000_000;
/** Starting amounts offered as chips. */

/** GoodCash's quote for an amount of naira (only the fields we use). */
export interface TopUpQuote {
  amountNaira: number;
  asset: TopUpAsset;
  mode: "live" | "test";
  youGet: { amount: number; minimum: number };
  fees: { label: string; usd: number }[];
  minimumNaira: number;
  validForSeconds: number;
}

/** What the app shows for one top-up. */
export interface TopUpView {
  id: string;
  status: TopUpStatus;
  amountNaira: number;
  asset: TopUpAsset;
  txHash: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export const TOPUP_ID_RE = /^tu_[0-9a-f]{24}$/;

export const isFinalTopUp = (s: TopUpStatus) => s === "delivered" || s === "failed" || s === "expired";

/** Whole naira only, inside GoodCash's limits. */
export function validNaira(n: number): boolean {
  return Number.isInteger(n) && n >= MIN_NAIRA && n <= MAX_NAIRA;
}

/** Digits only, no leading zeros, never above the maximum. "05,000" → "5000". */
export function cleanNaira(v: string): string {
  const d = v.replace(/\D/g, "").replace(/^0+/, "").slice(0, 7);
  return d && Number(d) > MAX_NAIRA ? String(MAX_NAIRA) : d;
}

/** Why an amount can't be quoted yet, in plain words, or null when it can. */
export function amountProblem(n: number): string | null {
  if (!n) return null;
  if (n < MIN_NAIRA) return `The smallest amount is ₦${MIN_NAIRA.toLocaleString("en-NG")}.`;
  if (n > MAX_NAIRA) return `The most at once is ₦${MAX_NAIRA.toLocaleString("en-NG")}.`;
  return null;
}

// ── Typing the amount in dollars ──────────────────────────────────────────────
// GoodCash takes naira only (a Nigerian bank transfer). Someone who thinks in
// dollars can type dollars: we turn it into naira at GoodCash's own rate and
// show exactly which naira they will pay.

export type TopUpUnit = "ngn" | "usd";

/** Digits and at most one dot with two decimals: "1,250.509" → "1250.50". */
export function cleanDollars(v: string): string {
  const [whole = "", ...rest] = v.replace(/[^\d.]/g, "").split(".");
  const w = whole.replace(/^0+(?=\d)/, "").slice(0, 5);
  return rest.length ? `${w || "0"}.${rest.join("").slice(0, 2)}` : w;
}

/** Whole naira for a dollar amount, rounded to the nearest naira. */
export function nairaForDollars(dollars: number, nairaPerDollar: number | null): number {
  if (!(dollars > 0) || !(nairaPerDollar && nairaPerDollar > 0)) return 0;
  return Math.round(dollars * nairaPerDollar);
}

/** Dollars (2 decimals, as typed text) for a naira amount, for switching units. */
export function dollarsForNaira(naira: number, nairaPerDollar: number | null): string {
  if (!(naira > 0) || !(nairaPerDollar && nairaPerDollar > 0)) return "";
  const d = Math.round((naira / nairaPerDollar) * 100) / 100;
  return d % 1 === 0 ? String(d) : d.toFixed(2);
}

/** The dollar limits that match GoodCash's naira limits at this rate. */
export function dollarProblem(naira: number, nairaPerDollar: number): string | null {
  if (!naira) return null;
  const fmt = (n: number) => `$${(Math.ceil(n * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (naira < MIN_NAIRA) return `The smallest amount is about ${fmt(MIN_NAIRA / nairaPerDollar)} (₦${MIN_NAIRA.toLocaleString("en-NG")}).`;
  if (naira > MAX_NAIRA) return `The most at once is about ${fmt(Math.floor((MAX_NAIRA / nairaPerDollar) * 100) / 100)} (₦${MAX_NAIRA.toLocaleString("en-NG")}).`;
  return null;
}

/** "1250.5" → "1,250.5": thousands grouped, decimals kept as typed. */
export function groupDollars(v: string): string {
  const [w, d] = v.split(".");
  const g = (w ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return d === undefined ? g : `${g}.${d}`;
}

/** A quote we can trust to show: every number present and sensible. */
export function parseTopUpQuote(raw: unknown): TopUpQuote | null {
  const q = raw as Partial<TopUpQuote> | null;
  const got = q?.youGet;
  if (!q || !got || typeof got.amount !== "number" || !(got.amount > 0)) return null;
  if (typeof q.amountNaira !== "number" || !(q.amountNaira > 0)) return null;
  const fees = Array.isArray(q.fees)
    ? q.fees.filter((f) => f && typeof f.label === "string" && typeof f.usd === "number" && Number.isFinite(f.usd))
    : [];
  return {
    amountNaira: q.amountNaira,
    asset: q.asset === "celo" ? "celo" : "g",
    mode: q.mode === "test" ? "test" : "live",
    youGet: { amount: got.amount, minimum: typeof got.minimum === "number" && got.minimum > 0 ? Math.min(got.minimum, got.amount) : got.amount },
    fees,
    minimumNaira: typeof q.minimumNaira === "number" ? q.minimumNaira : MIN_NAIRA,
    validForSeconds: typeof q.validForSeconds === "number" ? q.validForSeconds : 30,
  };
}

/** One GoodCash top-up object as the app shows it. Null when it isn't one. */
export function toTopUpView(raw: unknown): TopUpView | null {
  const t = raw as Partial<{ id: string; status: string; amountNaira: number; asset: string; txHash: string; createdAt: string; deliveredAt: string }> | null;
  if (!t || typeof t.id !== "string" || !TOPUP_ID_RE.test(t.id)) return null;
  const statuses: TopUpStatus[] = ["awaiting_payment", "paid_in", "delivered", "failed", "expired"];
  if (!statuses.includes(t.status as TopUpStatus)) return null;
  return {
    id: t.id,
    status: t.status as TopUpStatus,
    amountNaira: typeof t.amountNaira === "number" ? t.amountNaira : 0,
    asset: t.asset === "celo" ? "celo" : "g",
    txHash: typeof t.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(t.txHash) ? t.txHash : null,
    createdAt: typeof t.createdAt === "string" ? t.createdAt : new Date().toISOString(),
    deliveredAt: typeof t.deliveredAt === "string" ? t.deliveredAt : null,
  };
}

/** Which of the three steps a status has reached: 0 waiting for the transfer, 1 naira in, 2 delivered. */
export function topUpStage(s: TopUpStatus): 0 | 1 | 2 {
  return s === "delivered" ? 2 : s === "paid_in" ? 1 : 0;
}

/** Short label for the history list. */
export function topUpLabel(s: TopUpStatus): string {
  return { awaiting_payment: "Waiting for transfer", paid_in: "On its way", delivered: "Added", failed: "Not completed", expired: "Closed" }[s];
}

/** G$ (or CELO) per naira from a quote, for the "₦1 ≈ 5.78 G$" line. */
export function perNaira(q: TopUpQuote): number {
  return q.youGet.amount / q.amountNaira;
}

/** "28,915 G$" or "1.25 CELO". */
export function formatAsset(n: number, asset: TopUpAsset): string {
  return asset === "celo"
    ? `${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 3 : 2 })} CELO`
    : `${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 2 : 0 })} G$`;
}

/** "$0.02", or "under $0.01" for tiny lines. */
export function formatUsd(n: number): string {
  if (n > 0 && n < 0.01) return "under $0.01";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Our own reference on every order: the wallet, so a top-up can be tied back to it. */
export const partnerRefFor = (wallet: string) => `gd:${wallet.toLowerCase()}`;

/**
 * Events from GoodCash's panel. Browser events only move the screen along; the
 * truth always comes from GoodCash's server (our tracker reads it).
 */
export type WidgetEvent =
  | { type: "topup.created" | "topup.paid_in" | "topup.delivered" | "topup.failed"; topUp?: unknown }
  | { type: "closed" }
  | { type: "error"; code?: string; message?: string }
  | { type: string; topUp?: unknown };

/** The top-up an event is about, if it carries a valid one. */
export function topUpFromEvent(e: WidgetEvent): TopUpView | null {
  return "topUp" in e && e.topUp ? toTopUpView(e.topUp) : null;
}

/**
 * Our GoodCash PUBLISHABLE key (gc_pk_…, public by design), which GoodCash's
 * panel needs. Add money is offered only when it is set.
 *
 * Live since 19 Dec 2026 (set on Vercel). GoodCash stores keys only as hashes, so
 * a lost key can't be looked up: they issue a new one (partners.mjs rotate --kind pk),
 * which leaves the secret key and all history alone. Their allowed-site check is an
 * exact match, so both https://gooddrops.xyz and https://www.gooddrops.xyz are listed.
 */
export function topUpKey(env: string | undefined = process.env.NEXT_PUBLIC_GOODCASH_PK): string | null {
  const k = env?.trim();
  return k && /^gc_pk_(live|test)_[A-Za-z0-9_-]+$/.test(k) ? k : null;
}

/** "live" or "test", from the publishable key. */
export const keyMode = (k: string): "live" | "test" => (k.startsWith("gc_pk_live_") ? "live" : "test");
