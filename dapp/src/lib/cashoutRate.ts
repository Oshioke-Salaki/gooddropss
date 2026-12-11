// Dollar view of a cash out: what G$ is worth in dollars and naira right now,
// read from a GoodCash quote (the same price the withdrawal itself would get),
// and conversions between a dollar amount and a G$ amount.
//
// GoodCash quotes in naira and gives its dollar-to-naira rate, so the G$ price
// in dollars is the quote's naira before fees, per G$, over that rate. Prices
// move a little with the size of the withdrawal, so these are "about" figures
// for showing and for turning a typed dollar amount into G$. The quote for the
// exact G$ amount is still what the person confirms.

import type { Quote } from "@/lib/goodcash";

export interface CashOutRate {
  /** Naira per 1 G$, before fees. */
  nairaPerG: number;
  /** Dollars per 1 G$, before fees. */
  dollarsPerG: number;
  /** Naira per $1, GoodCash's rate. */
  nairaPerDollar: number;
}

/**
 * The rate inside a quote, before any fee: what the bank gets plus the
 * naira-priced fees, over the G$ left after the G$-priced fees. Null when the
 * quote can't give a sensible rate (nothing received, no dollar rate).
 */
export function rateFromQuote(q: Pick<Quote, "amountG" | "receive" | "fees" | "nairaPerDollar">): CashOutRate | null {
  const nairaFees = q.fees.reduce((t, f) => t + (typeof f.naira === "number" ? f.naira : 0), 0);
  const gOff = q.fees.reduce((t, f) => t + (typeof f.naira !== "number" && f.amountG ? Number(f.amountG) : 0), 0);
  const base = Number(q.amountG) - gOff;
  const naira = q.receive.naira + nairaFees;
  if (!(base > 0) || !(naira > 0) || !(q.nairaPerDollar > 0)) return null;
  const nairaPerG = naira / base;
  return { nairaPerG, dollarsPerG: nairaPerG / q.nairaPerDollar, nairaPerDollar: q.nairaPerDollar };
}

/** Whole G$ for a dollar amount, rounded down so it never asks for more than typed. "" when there's nothing to convert. */
export function gFromDollars(dollars: string, rate: CashOutRate | null): string {
  const d = Number(dollars);
  if (!rate || !(d > 0)) return "";
  return String(Math.floor(d / rate.dollarsPerG));
}

/** Dollars for a G$ amount, to the cent, rounded down. "" when there's nothing to convert. */
export function dollarsFromG(g: string | number, rate: CashOutRate | null): string {
  const n = Number(g);
  if (!rate || !(n > 0)) return "";
  const cents = Math.floor(n * rate.dollarsPerG * 100 + 1e-9);
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/** "$40", "$1,250.50", "under $0.01". */
export function formatDollars(n: number): string {
  if (!(n > 0)) return "$0";
  if (n < 0.01) return "under $0.01";
  const whole = Number.isInteger(Math.round(n * 100) / 100) && Math.round(n * 100) % 100 === 0;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** "1,000 G$ = $0.12", picking a round G$ amount that gives a readable dollar figure. */
export function gPriceLine(rate: CashOutRate): string {
  let g = 1;
  while (g < 1_000_000 && g * rate.dollarsPerG < 0.1) g *= 10;
  const usd = g * rate.dollarsPerG;
  const shown = usd >= 1 ? usd.toLocaleString("en-US", { maximumFractionDigits: 2 }) : usd.toLocaleString("en-US", { maximumSignificantDigits: 2 });
  return `${g.toLocaleString("en-US")} G$ = $${shown}`;
}
