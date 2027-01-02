// What people who come through a partner app do on GoodDrops: for /admin/partners.
// Pure (no I/O), so it's tested; storage is in lib/partnerStore.
//
// Two ways someone is tied to a partner:
//   door  signed in with "Continue with <partner>". Certain: the wallet belongs
//         to the partner's app. Everything that wallet ever did counts.
//   link  opened the partner's link (?via=<partner>) and signed in another way.
//         What they did from that visit on counts.

import { DROP_STATUS, type Drop } from "@/types";
import { ngDay } from "@/lib/valoraStats";

export const PARTNER_VIAS = ["door", "link"] as const;
export type PartnerVia = (typeof PARTNER_VIAS)[number];

/** Counted per day and partner. "visit" is a visit through the partner's link. */
export const PARTNER_STEPS = ["visit", "tapped", "started", "signed_in", "cancelled", "failed"] as const;
export type PartnerStep = (typeof PARTNER_STEPS)[number];
export type PartnerSteps = Record<PartnerStep, number>;

export interface PartnerSeen { partner: string; via: PartnerVia; address: string; first: number; last: number }

/**
 * new   their first drop on GoodDrops ever was through this partner
 * here  they were already playing before
 * idle  signed in, but never hid or found a drop
 */
export type PartnerOrigin = "new" | "here" | "idle";

export interface PartnerPerson {
  /** Identity root, or the wallet itself if not verified. */
  root: string;
  wallet: string;
  name?: string;
  via: PartnerVia;
  origin: PartnerOrigin;
  first: number; last: number;
  hidden: number; hiddenG: number; found: number; foundG: number;
  /** Different days they hid or found something. */
  days: number;
  /** Friends they've brought to GoodDrops. */
  friends: number;
}

export interface PartnerSummary {
  id: string;
  people: number; brought: number; here: number; idle: number;
  /** Passed the GoodDollar face check. Null when it couldn't be read. */
  verified: number | null;
  /** Opened the app or played in the last 7 days. */
  active7d: number;
  /** First drop ever, through this partner, in the last 7 days. */
  brought7d: number;
  played: number;
  /** Played on two or more different days. */
  cameBack: number;
  hidden: number; hiddenG: number; found: number; foundG: number;
  friends: number;
  steps: PartnerSteps;
  /** Tries are failing and nobody gets in: their app probably doesn't allow our site. */
  broken: boolean;
  /** Last 14 days in Nigeria, oldest first. */
  days: { day: string; playing: number; brought: number }[];
  list: PartnerPerson[];
}

export interface PartnersReport {
  at: number;
  /** When the first partner sign-in was recorded; null before that. */
  since: number | null;
  /** Everyone from any partner, one per person. */
  people: number; brought: number; active7d: number;
  brought7d: number;
  /** All of GoodDrops, for comparison: people whose first drop was in the last 7 days. */
  allNew7d: number;
  partners: PartnerSummary[];
}

const DAY = 86_400, LIST_MAX = 200, BROKEN_MIN = 3;
const wholeG = (wei: bigint) => Number(wei / 10n ** 18n);

interface Act { root: string; wallet: string; at: number; g: number; kind: "hidden" | "found" }

export function partnersReport(
  { ids, seen, steps, drops, roots, friends, verified, now }: {
    ids: string[]; seen: PartnerSeen[]; steps: Record<string, PartnerSteps>; drops: Drop[];
    roots: Map<string, string>; friends: Map<string, number>; verified: Set<string> | null; now: number;
  },
): PartnersReport {
  const rootOf = (a: string) => roots.get(a) ?? a;
  const wanted = new Set(seen.map((s) => rootOf(s.address)));

  // One pass over the drops: each person's first ever, and everything partner people did.
  const firstEver = new Map<string, { at: number; wallet: string }>();
  const acts = new Map<string, Act[]>();
  const note = (wallet: string, at: number, amount: bigint, kind: Act["kind"]) => {
    const root = rootOf(wallet), f = firstEver.get(root);
    if (!f || at < f.at) firstEver.set(root, { at, wallet });
    if (!wanted.has(root)) return;
    const list = acts.get(root) ?? [];
    if (!list.length) acts.set(root, list);
    list.push({ root, wallet, at, g: wholeG(amount), kind });
  };
  for (const d of drops) {
    note(d.dropper.toLowerCase(), Number(d.createdAt), d.amount, "hidden");
    if (d.status === DROP_STATUS.Claimed) note(d.claimer.toLowerCase(), Number(d.claimedAt), d.amount, "found");
  }

  const week = now - 7 * DAY;
  const everyone = new Map<string, { brought: boolean; active: boolean; brought7d: boolean }>();

  const partners = ids.map((id): PartnerSummary => {
    const people = new Map<string, { doors: Set<string>; linkAt: number; first: number; last: number; wallet: string }>();
    for (const s of seen) {
      if (s.partner !== id) continue;
      const root = rootOf(s.address);
      const p = people.get(root) ?? { doors: new Set<string>(), linkAt: Infinity, first: s.first, last: 0, wallet: s.address };
      people.set(root, p);
      if (s.via === "door") p.doors.add(s.address); else p.linkAt = Math.min(p.linkAt, s.first);
      p.first = Math.min(p.first, s.first);
      if (s.last > p.last) { p.last = s.last; p.wallet = s.address; }
    }

    const days = Array.from({ length: 14 }, (_, i) => ({ day: ngDay(now - (13 - i) * DAY), who: new Set<string>(), brought: 0 }));
    const dayAt = new Map(days.map((d) => [d.day, d]));
    let brought7d = 0, active7d = 0;

    const list = [...people].map(([root, p]): PartnerPerson => {
      const counts = (wallet: string, at: number) => p.doors.has(wallet) || at >= p.linkAt;
      const row: PartnerPerson = {
        root, wallet: p.wallet, via: p.doors.size ? "door" : "link", origin: "idle", first: p.first, last: p.last,
        hidden: 0, hiddenG: 0, found: 0, foundG: 0, days: 0, friends: friends.get(root) ?? 0,
      };
      const played = new Set<string>();
      for (const a of acts.get(root) ?? []) {
        if (!counts(a.wallet, a.at)) continue;
        const day = ngDay(a.at);
        played.add(day);
        dayAt.get(day)?.who.add(root);
        row.last = Math.max(row.last, a.at);
        row.first = Math.min(row.first, a.at);
        if (a.kind === "hidden") { row.hidden++; row.hiddenG += a.g; } else { row.found++; row.foundG += a.g; }
      }
      row.days = played.size;
      const f = firstEver.get(root);
      if (f) row.origin = counts(f.wallet, f.at) ? "new" : "here";
      const isNew = row.origin === "new", fresh = isNew && f!.at >= week, active = row.last >= week;
      if (isNew) { const d = dayAt.get(ngDay(f!.at)); if (d) d.brought++; }
      if (fresh) brought7d++;
      if (active) active7d++;
      const e = everyone.get(root);
      everyone.set(root, { brought: isNew || !!e?.brought, active: active || !!e?.active, brought7d: fresh || !!e?.brought7d });
      return row;
    });

    const sum = (f: (p: PartnerPerson) => number) => list.reduce((t, p) => t + f(p), 0);
    const s = steps[id] ?? emptySteps();
    return {
      id, people: list.length,
      brought: sum((p) => +(p.origin === "new")), here: sum((p) => +(p.origin === "here")), idle: sum((p) => +(p.origin === "idle")),
      verified: verified && sum((p) => +verified.has(p.root)),
      active7d, brought7d,
      played: sum((p) => +(p.days > 0)), cameBack: sum((p) => +(p.days > 1)),
      hidden: sum((p) => p.hidden), hiddenG: sum((p) => p.hiddenG), found: sum((p) => p.found), foundG: sum((p) => p.foundG),
      friends: sum((p) => p.friends),
      steps: s, broken: s.signed_in === 0 && s.failed >= BROKEN_MIN,
      days: days.map((d) => ({ day: d.day, playing: d.who.size, brought: d.brought })),
      list: list.sort((a, b) => b.hidden + b.found - (a.hidden + a.found) || b.last - a.last).slice(0, LIST_MAX),
    };
  });

  const all = [...everyone.values()];
  return {
    at: now,
    since: seen.length ? Math.min(...seen.map((s) => s.first)) : null,
    people: all.length,
    brought: all.filter((e) => e.brought).length,
    active7d: all.filter((e) => e.active).length,
    brought7d: all.filter((e) => e.brought7d).length,
    allNew7d: [...firstEver.values()].filter((f) => f.at >= week).length,
    partners,
  };
}

export const emptySteps = () => Object.fromEntries(PARTNER_STEPS.map((s) => [s, 0])) as PartnerSteps;

/** Add up the daily counters ("<partner>:<step>" fields; values arrive as strings or numbers). */
export function sumPartnerSteps(ids: string[], days: (Record<string, unknown> | null)[]): Record<string, PartnerSteps> {
  return Object.fromEntries(ids.map((id) => {
    const out = emptySteps();
    for (const d of days) for (const s of PARTNER_STEPS) out[s] += Number(d?.[`${id}:${s}`] ?? 0) || 0;
    return [id, out];
  }));
}

/** A short message with the numbers worth sharing, to send to the partner. No names or wallets. */
export function partnerUpdate(name: string, p: PartnerSummary, now: number): string {
  const one = (n: number, a: string, b: string) => `${n.toLocaleString("en-US")} ${n === 1 ? a : b}`;
  const date = new Date(now * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });
  return [
    `${name} on GoodDrops, ${date}`,
    "",
    `${one(p.people, "person has", "people have")} come to GoodDrops from ${name}.`,
    `${one(p.brought, "is", "are")} new to GoodDrops.`,
    `${one(p.active7d, "was", "were")} active in the last 7 days.`,
    `Together they found ${one(p.found, "drop", "drops")} and hid ${p.hidden.toLocaleString("en-US")}.`,
  ].join("\n");
}
