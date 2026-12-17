// What people who come through Valora do on GoodDrops: for /admin/valora.
// Pure (no I/O), so it's tested; storage is in lib/valoraStore.
//
// Two groups, kept apart:
//   wallet  signed in with their Valora wallet. Certain: the wallet itself names
//           the app it came from, on any browser. Their drops are counted here.
//   other   signed in another way (email) inside an app browser that looks like
//           Valora's. Valora doesn't identify its browser, so this is a guess and
//           only the number of people is shown.

import { DROP_STATUS, type Drop } from "@/types";

export const VALORA_VIAS = ["wallet", "other"] as const;
export type ValoraVia = (typeof VALORA_VIAS)[number];

/** Connection steps counted per day. "opened" is once per visit, in an app browser that looks like Valora's. */
export const VALORA_STEPS = [
  "opened", "started", "connected",
  "failed_walletconnect_start", "failed_timeout", "failed_declined", "failed_error",
] as const;
export type ValoraStep = (typeof VALORA_STEPS)[number];

export interface ValoraSeen { address: string; first: number; last: number }

export interface ValoraPerson {
  /** Identity root, or the wallet itself if not verified. */
  root: string;
  wallet: string;
  first: number; last: number;
  hidden: number; hiddenG: number;
  found: number; foundG: number;
}

export interface ValoraDropRow {
  id: string; at: number; amountG: number; by: string;
  state: "live" | "found" | "taken back" | "expired";
}

export interface ValoraReport {
  at: number;
  /** When the first Valora wallet was recorded; null before that. */
  since: number | null;
  people: number; active7d: number; new7d: number;
  hidden: number; hiddenG: number; found: number; foundG: number;
  /** People who hid or found at least one drop with their Valora wallet. */
  played: number;
  otherSignIns: number;
  /** Last 14 days in Nigeria, oldest first. */
  days: { day: string; hidden: number; found: number }[];
  list: ValoraPerson[];
  recentHidden: ValoraDropRow[];
  recentFound: ValoraDropRow[];
}

const DAY = 86_400;
const LIST_MAX = 200, RECENT_MAX = 30;
const wholeG = (wei: bigint) => Number(wei / 10n ** 18n);
/** Calendar day in Nigeria (UTC+1, no daylight saving). */
export const ngDay = (s: number) => new Date((s + 3600) * 1000).toISOString().slice(0, 10);

function dropState(d: Drop, now: number): ValoraDropRow["state"] {
  if (d.status === DROP_STATUS.Claimed) return "found";
  if (d.status === DROP_STATUS.Reclaimed) return "taken back";
  return Number(d.expiry) > now ? "live" : "expired";
}

export function valoraReport(
  { wallets, others, drops, roots, now }:
  { wallets: ValoraSeen[]; others: ValoraSeen[]; drops: Drop[]; roots: Map<string, string>; now: number },
): ValoraReport {
  const rootOf = (a: string) => roots.get(a) ?? a;
  const people = new Map<string, ValoraPerson>();
  const mine = new Set<string>();
  for (const w of wallets) {
    const address = w.address.toLowerCase();
    mine.add(address);
    const root = rootOf(address);
    const p = people.get(root);
    if (!p) {
      people.set(root, { root, wallet: address, first: w.first, last: w.last, hidden: 0, hiddenG: 0, found: 0, foundG: 0 });
    } else {
      p.first = Math.min(p.first, w.first);
      if (w.last > p.last) { p.last = w.last; p.wallet = address; }
    }
  }

  const days = Array.from({ length: 14 }, (_, i) => ({ day: ngDay(now - (13 - i) * DAY), hidden: 0, found: 0 }));
  const dayAt = new Map(days.map((d) => [d.day, d]));
  const recentHidden: ValoraDropRow[] = [], recentFound: ValoraDropRow[] = [];
  let hidden = 0, hiddenG = 0, found = 0, foundG = 0;

  for (const d of drops) {
    const g = wholeG(d.amount);
    const dropper = d.dropper.toLowerCase(), claimer = d.claimer.toLowerCase();
    if (mine.has(dropper)) {
      const p = people.get(rootOf(dropper))!, at = Number(d.createdAt);
      p.hidden++; p.hiddenG += g; hidden++; hiddenG += g;
      const day = dayAt.get(ngDay(at)); if (day) day.hidden++;
      recentHidden.push({ id: d.id.toString(), at, amountG: g, by: dropper, state: dropState(d, now) });
    }
    if (d.status === DROP_STATUS.Claimed && mine.has(claimer)) {
      const p = people.get(rootOf(claimer))!, at = Number(d.claimedAt);
      p.found++; p.foundG += g; found++; foundG += g;
      const day = dayAt.get(ngDay(at)); if (day) day.found++;
      recentFound.push({ id: d.id.toString(), at, amountG: g, by: claimer, state: "found" });
    }
  }

  const all = [...people.values()];
  const newest = (a: ValoraDropRow, b: ValoraDropRow) => b.at - a.at;
  // Someone who uses their Valora wallet isn't also counted as "another way".
  const otherRoots = new Set(others.map((o) => rootOf(o.address.toLowerCase())).filter((r) => !people.has(r)));
  return {
    at: now,
    since: all.length ? Math.min(...all.map((p) => p.first)) : null,
    people: all.length,
    active7d: all.filter((p) => now - p.last <= 7 * DAY).length,
    new7d: all.filter((p) => now - p.first <= 7 * DAY).length,
    hidden, hiddenG, found, foundG,
    played: all.filter((p) => p.hidden + p.found > 0).length,
    otherSignIns: otherRoots.size,
    days,
    list: all.sort((a, b) => b.hidden + b.found - (a.hidden + a.found) || b.last - a.last).slice(0, LIST_MAX),
    recentHidden: recentHidden.sort(newest).slice(0, RECENT_MAX),
    recentFound: recentFound.sort(newest).slice(0, RECENT_MAX),
  };
}

/** Add up the per-day step counters (Redis hashes; values arrive as strings or numbers). */
export function sumSteps(days: (Record<string, unknown> | null)[]): Record<ValoraStep, number> {
  const out = Object.fromEntries(VALORA_STEPS.map((s) => [s, 0])) as Record<ValoraStep, number>;
  for (const d of days) for (const s of VALORA_STEPS) out[s] += Number(d?.[s] ?? 0) || 0;
  return out;
}
