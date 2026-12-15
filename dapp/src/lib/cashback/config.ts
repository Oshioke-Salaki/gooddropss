// Shop cashback: a shop gives part of a G$ payment back to the customer as a
// drop that waits at the shop for their next visit.
//
// How the money moves (same safety as always-on drops, lib/alwaysOn):
//   - The shop approves a G$ spending limit to the seeding wallet. Nothing
//     leaves the shop's wallet until a customer has earned cashback.
//   - A verified payment (lib/spotPaymentStore) earns cashback once per person
//     per day, within the shop's monthly budget.
//   - The engine pulls what's owed and hides one drop per cashback. It has no
//     map spot (0,0, like a welcome chest), its clue carries [P:][K:spot.n], and
//     only the person who paid can claim it, at the shop, from the next day.
//   - Uncollected cashback comes back to the shop's records after 7 days and is
//     reused; turning cashback off refunds whatever is held.
//
// Pure and client-safe: the merchant page and the API share these checks.

import { keccak256, toBytes } from "viem";

export interface CashbackSettings {
  /** Percent of each payment given back. */
  percent: number;
  /** Most G$ back on one payment. */
  capG: number;
  /** Smallest payment that earns cashback. */
  minPaymentG: number;
  /** Most G$ given back in a calendar month (Nigeria time). */
  monthlyBudgetG: number;
}

export type CashbackStatus = "active" | "paused" | "ended";

export interface CashbackOffer extends CashbackSettings {
  spotId: string;
  /** Lowercase wallet that approved the spending limit (the shop's owner). */
  owner: string;
  status: CashbackStatus;
  createdAt: number;
  updatedAt: number;
  /** Who paused it: a shop can't resume what an admin paused. */
  pausedBy?: "owner" | "admin";
  /** The shop's name when cashback was saved, for the drop's clue. */
  shopName?: string;
}

/** One earned cashback. Written once when earned; its drop is linked by the engine. */
export interface CashbackItem {
  /** `${spotId}.${n}`, also the on-chain tag. */
  key: string;
  spotId: string;
  root: string;
  wallet: string;
  payTx: string;
  paymentWei: string;
  amountG: number;
  earnedAt: number;
  /** Collectable from this time (start of the next day, Nigeria time)... */
  availableAt: number;
  /** ...until this time; then it goes back to the shop. */
  expiry: number;
  /** Shop location: the drop has none on chain. */
  lat: number;
  lng: number;
}

export const LIMITS = {
  percentMin: 1, percentMax: 20,
  capMin: 1, capMax: 500,
  minPaymentMax: 100_000,
  budgetMax: 1_000_000,
} as const;

export const DEFAULTS: CashbackSettings = { percent: 5, capG: 50, minPaymentG: 50, monthlyBudgetG: 5_000 };

/** Days a cashback waits for its customer after it becomes collectable. */
export const COLLECT_DAYS = 7;
/** A cashback the engine couldn't fund within this long is let go (the shop's limit or G$ ran out). */
export const FUND_WITHIN_S = 3 * 86_400;
export const LAGOS_OFFSET_S = 3600;
const DAY = 86_400;

const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

export function validateCashback(raw: unknown): { ok: true; settings: CashbackSettings } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Missing cashback details." };
  const r = raw as Record<string, unknown>;
  const { percent, capG, minPaymentG, monthlyBudgetG } = r;
  if (!isInt(percent) || percent < LIMITS.percentMin || percent > LIMITS.percentMax) {
    return { ok: false, error: `Cashback must be ${LIMITS.percentMin}% to ${LIMITS.percentMax}%.` };
  }
  if (!isInt(capG) || capG < LIMITS.capMin || capG > LIMITS.capMax) {
    return { ok: false, error: `The most back per payment must be ${LIMITS.capMin} to ${LIMITS.capMax} G$.` };
  }
  if (!isInt(minPaymentG) || minPaymentG < 1 || minPaymentG > LIMITS.minPaymentMax) {
    return { ok: false, error: "The smallest payment must be at least 1 G$." };
  }
  if (Math.floor((minPaymentG * percent) / 100) < 1) {
    return { ok: false, error: `At ${percent}%, the smallest payment must be at least ${Math.ceil(100 / percent)} G$ to earn 1 G$ back.` };
  }
  if (!isInt(monthlyBudgetG) || monthlyBudgetG < capG) return { ok: false, error: "The monthly budget must cover at least one payment's cashback." };
  if (monthlyBudgetG > LIMITS.budgetMax) return { ok: false, error: `The monthly budget can be up to ${LIMITS.budgetMax.toLocaleString("en")} G$.` };
  return { ok: true, settings: { percent, capG, minPaymentG, monthlyBudgetG } };
}

/** Whole G$ back on a payment; 0 when it doesn't qualify. */
export function cashbackFor(paymentWei: bigint, s: CashbackSettings): number {
  const paidG = Number(paymentWei / 10n ** 18n);
  if (paidG < s.minPaymentG) return 0;
  const g = Math.min(s.capG, Math.floor((paidG * s.percent) / 100));
  return g >= 1 ? g : 0;
}

/** Nigeria-time day and month keys. */
export function lagosDay(nowS: number): string {
  return new Date((nowS + LAGOS_OFFSET_S) * 1000).toISOString().slice(0, 10);
}
export function lagosMonth(nowS: number): string {
  return lagosDay(nowS).slice(0, 7);
}

/** When cashback earned at `earnedAt` can be collected: the next day in Nigeria, for COLLECT_DAYS days. */
export function collectWindow(earnedAt: number): { availableAt: number; expiry: number } {
  const local = earnedAt + LAGOS_OFFSET_S;
  const availableAt = local - (local % DAY) + DAY - LAGOS_OFFSET_S;
  return { availableAt, expiry: availableAt + COLLECT_DAYS * DAY };
}

// ── The on-chain tag ──────────────────────────────────────────────────────────

const SPOT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TAG_RE = /^\[P:\]\[K:([A-Za-z0-9_-]{1,64})\.(\d{1,9})\]/;
export const HINT_MAX_BYTES = 200;

/** The engine account a shop's cashback money is recorded under. */
export const accountId = (spotId: string) => `cb-${spotId}`;
export const spotOfAccount = (id: string): string | null => (id.startsWith("cb-") ? id.slice(3) : null);
export const itemKey = (spotId: string, n: number) => `${spotId}.${n}`;

/** Private ([P:]) so it never shows on the public map; [K:spot.n] names the cashback. */
export function cashbackHint(spotId: string, n: number, shopName: string): string {
  if (!SPOT_ID_RE.test(spotId)) throw new Error("bad spot id");
  const tag = `[P:][K:${itemKey(spotId, n)}]`;
  let clue = `Cashback at ${shopName.replace(/[[\]]/g, "")}`;
  const enc = new TextEncoder();
  while (clue && enc.encode(tag + clue).length > HINT_MAX_BYTES) clue = [...clue].slice(0, -1).join("");
  return tag + clue.trimEnd();
}

/** The cashback a drop's clue names, or null. Read from the chain, so the claim gate can fail closed. */
export function parseCashbackHint(hint: string): { spotId: string; n: number; key: string } | null {
  const m = hint.match(TAG_RE);
  if (!m) return null;
  const n = Number(m[2]);
  return { spotId: m[1], n, key: itemKey(m[1], n) };
}

/** Short fingerprint of the settings, for the owner to sign. */
export function cashbackDigest(s: CashbackSettings | null): string {
  if (!s) return "none";
  return keccak256(toBytes(JSON.stringify([s.percent, s.capG, s.minPaymentG, s.monthlyBudgetG]))).slice(0, 18);
}

export type CashbackAction = "save" | "pause" | "resume" | "end";

/** What the shop owner's wallet signs. Bound to the action, shop, settings and time. */
export function cashbackMessage(action: CashbackAction, spotId: string, timestamp: number, digest: string): string {
  return [
    "GoodDrops shop cashback",
    `Action: ${action}`,
    `Shop: ${spotId}`,
    `Content: ${digest}`,
    `Time: ${timestamp}`,
  ].join("\n");
}

/** One line a customer reads: "5% back, up to 50 G$". */
export function offerLine(s: Pick<CashbackSettings, "percent" | "capG">): string {
  return `${s.percent}% back, up to ${s.capG.toLocaleString("en")} G$`;
}

/** "tomorrow", or the weekday and date in Nigeria ("Tue 22 Dec"). */
export function readyDay(availableAt: number, nowS: number): string {
  if (lagosDay(availableAt) === lagosDay(nowS + 86_400)) return "tomorrow";
  return new Date(availableAt * 1000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Africa/Lagos" });
}
