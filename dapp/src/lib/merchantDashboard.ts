// A shop's dashboard numbers: sales, customers and G$ received. Pure: the route
// gathers the shop's verified payments and each payer's identity root, this
// folds them into what the owner reads. Customers are people (identity roots),
// so one person paying from two wallets counts once. Counts only, no addresses.

import type { SpotPayment } from "@/types";

export const LAGOS_OFFSET_S = 3600;
export const CHART_DAYS = 14;
const DAY = 86_400;
const WEI = 10n ** 18n;

export interface DashDay { day: string; g: number; payments: number }

export interface MerchantDashboard {
  /** All time, from the running counters (never capped). */
  totalG: number;
  totalPayments: number;
  todayG: number;
  todayPayments: number;
  /** Last 30 days. */
  monthG: number;
  monthPayments: number;
  /** Distinct people who paid in the last 30 days, and how many of them paid more than once. */
  customers30d: number;
  repeat30d: number;
  /** People whose first payment here was in the last 7 days; null when the list is capped (an old first payment may be missing). */
  new7d: number | null;
  /** Distinct people across the stored payments. */
  customersAll: number;
  avgSaleG: number;
  /** Last CHART_DAYS Nigeria days, oldest first, zeros filled. */
  days: DashDay[];
  /** The stored list holds only the newest payments: people counts cover those. */
  capped: boolean;
}

const lagosDay = (s: number) => new Date((s + LAGOS_OFFSET_S) * 1000).toISOString().slice(0, 10);
const toG = (wei: bigint) => Number(wei / WEI);

export function buildDashboard(input: {
  payments: SpotPayment[];
  totals: { count: number; totalWei: bigint };
  /** wallet (lowercase) -> identity root; missing means the wallet is its own person. */
  rootOf: Map<string, string>;
  nowS: number;
}): MerchantDashboard {
  const { payments, totals, rootOf, nowS } = input;
  const who = (p: SpotPayment) => {
    const w = p.payer.toLowerCase();
    return (rootOf.get(w) ?? w).toLowerCase();
  };
  const today = lagosDay(nowS);
  const since30 = nowS - 30 * DAY;
  const since7 = nowS - 7 * DAY;

  const dayList: DashDay[] = [];
  for (let i = CHART_DAYS - 1; i >= 0; i--) dayList.push({ day: lagosDay(nowS - i * DAY), g: 0, payments: 0 });
  const byDay = new Map(dayList.map((d) => [d.day, d]));

  let todayWei = 0n, todayN = 0, monthWei = 0n, monthN = 0;
  const count30 = new Map<string, number>();
  const firstSeen = new Map<string, number>();
  for (const p of payments) {
    let wei = 0n;
    try { wei = BigInt(p.amount); } catch { continue; }
    const person = who(p);
    firstSeen.set(person, Math.min(firstSeen.get(person) ?? Infinity, p.ts));
    const d = lagosDay(p.ts);
    if (d === today) { todayWei += wei; todayN++; }
    if (p.ts >= since30) {
      monthWei += wei; monthN++;
      count30.set(person, (count30.get(person) ?? 0) + 1);
    }
    const slot = byDay.get(d);
    if (slot) { slot.g += toG(wei); slot.payments++; }
  }
  const capped = totals.count > payments.length;
  return {
    totalG: toG(totals.totalWei),
    totalPayments: totals.count,
    todayG: toG(todayWei),
    todayPayments: todayN,
    monthG: toG(monthWei),
    monthPayments: monthN,
    customers30d: count30.size,
    repeat30d: [...count30.values()].filter((n) => n > 1).length,
    new7d: capped ? null : [...firstSeen.values()].filter((t) => t >= since7).length,
    customersAll: firstSeen.size,
    avgSaleG: totals.count ? Math.round(toG(totals.totalWei) / totals.count) : 0,
    days: dayList,
    capped,
  };
}
