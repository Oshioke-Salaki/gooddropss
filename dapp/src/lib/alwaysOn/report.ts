// The impact report for an always-on campaign: what the sponsor's money did.
//
// Pure and client-safe (types plus one function), so it is tested on its own
// and the same numbers show in the sponsor portal, the shared page and admin.
//
// What it counts, from the campaign's own drops:
//   people reached   distinct verified people who found a drop. Wallets of one
//                    person collapse to their GoodDollar identity, so someone
//                    with two wallets counts once. Every finder passed the
//                    on-chain face-verification check to claim at all.
//   new to GoodDrops people whose first find anywhere on GoodDrops was one of
//                    these drops.
//   came back        people who found two or more of these drops.
//   find rate        found / (found + expired unfound). Drops still on the map
//                    aren't counted either way yet.
//
// It never carries an address or an exact spot: counts, area names and days only.

import { DROP_STATUS, type Drop } from "@/types";
import type { AonCampaign } from "@/lib/alwaysOn/config";

export interface ReportDay { day: string; found: number; g: number; people: number }
export interface ReportArea { label: string; placed: number; found: number; g: number; people: number }

export interface AonReport {
  v: 1;
  campaign: Pick<AonCampaign, "id" | "name" | "description" | "color" | "logo" | "status" | "createdAt"
    | "startHour" | "endHour" | "days" | "totalBudgetG">;
  /** When these numbers were worked out (unix s). */
  at: number;
  /** First drop placed, or null before any. */
  since: number | null;
  people: number;
  gFound: number;
  dropsFound: number;
  dropsPlaced: number;
  dropsLive: number;
  /** Expired before anyone found them (they go back into the budget). */
  dropsUnfound: number;
  /** G$ per person reached, or null before anyone. */
  costPerPersonG: number | null;
  /** 0..1, or null before any drop has settled. */
  findRate: number | null;
  newPeople: number;
  returningPeople: number;
  /** One row per Lagos day from the first drop to today (last 92 at most), zeros included. */
  days: ReportDay[];
  /** Busiest first. */
  areas: ReportArea[];
  /** Finds per Lagos hour, 0..23. */
  hours: number[];
  /** The 3-hour stretch with the most finds, once there are enough finds to say. */
  busiest: { from: number; to: number } | null;
}

export interface ReportInput {
  campaign: AonCampaign;
  /** This campaign's drops. */
  drops: Drop[];
  /** wallet (lowercase) -> identity root; a wallet missing here counts as itself. */
  rootOf: Map<string, string>;
  /** identity root -> unix s of that person's first find anywhere on GoodDrops. */
  firstFindOf: Map<string, number>;
  nowS: number;
}

const LAGOS_OFFSET_S = 3600;
const DAYS_MAX = 92;
const BUSIEST_MIN_FINDS = 5;
const tag = (id: string) => `[C:${id}]`;

/** G$ from wei, to the cent. */
export const gOf = (wei: bigint) => Number(wei / 10n ** 16n) / 100;
const lagosDay = (s: number) => new Date((s + LAGOS_OFFSET_S) * 1000).toISOString().slice(0, 10);
const lagosHour = (s: number) => Math.floor((((s + LAGOS_OFFSET_S) % 86_400) + 86_400) % 86_400 / 3600);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The area a drop was placed in, from its clue: "[C:id]Somewhere in Barnawa" -> "Barnawa". */
export function areaOf(hint: string, campaignId: string): string {
  let s = hint.startsWith(tag(campaignId)) ? hint.slice(tag(campaignId).length) : hint;
  s = s.replace(/^(Somewhere in|Near)\s+/i, "").trim();
  return s || "Other";
}

export function buildReport(i: ReportInput): AonReport {
  const c = i.campaign;
  const who = (w: string) => i.rootOf.get(w.toLowerCase()) ?? w.toLowerCase();

  let gFound = 0, found = 0, live = 0, unfound = 0;
  let since: number | null = null;
  const finds = new Map<string, number>();                 // person -> finds here
  const firstHere = new Map<string, number>();             // person -> first find here
  const dayRows = new Map<string, { found: number; g: number; people: Set<string> }>();
  const areaRows = new Map<string, { placed: number; found: number; g: number; people: Set<string> }>();
  const hours = new Array<number>(24).fill(0);

  for (const d of i.drops) {
    if (d.createdAt) since = since === null ? d.createdAt : Math.min(since, d.createdAt);
    const label = areaOf(d.hint, c.id);
    const area = areaRows.get(label) ?? { placed: 0, found: 0, g: 0, people: new Set<string>() };
    area.placed++;
    areaRows.set(label, area);

    if (d.status === DROP_STATUS.Claimed && d.claimedAt) {
      const p = who(d.claimer);
      const g = gOf(d.amount);
      found++; gFound += g;
      finds.set(p, (finds.get(p) ?? 0) + 1);
      firstHere.set(p, Math.min(firstHere.get(p) ?? Infinity, d.claimedAt));
      area.found++; area.g += g; area.people.add(p);
      const key = lagosDay(d.claimedAt);
      const row = dayRows.get(key) ?? { found: 0, g: 0, people: new Set<string>() };
      row.found++; row.g += g; row.people.add(p);
      dayRows.set(key, row);
      hours[lagosHour(d.claimedAt)]++;
    } else if (d.status === DROP_STATUS.Reclaimed || d.expiry <= i.nowS) {
      unfound++;
    } else {
      live++;
    }
  }

  let newPeople = 0;
  for (const [p, t] of firstHere) {
    const first = i.firstFindOf.get(p);
    if (first === undefined || first >= t) newPeople++;
  }

  // Every day from the first drop to today, so quiet days show as quiet, not missing.
  const days: ReportDay[] = [];
  if (since !== null) {
    const startDay = lagosDay(Math.max(since, i.nowS - (DAYS_MAX - 1) * 86_400));
    for (let t = Date.parse(`${startDay}T00:00:00Z`), end = Date.parse(`${lagosDay(i.nowS)}T00:00:00Z`); t <= end; t += 86_400_000) {
      const key = new Date(t).toISOString().slice(0, 10);
      const r = dayRows.get(key);
      days.push({ day: key, found: r?.found ?? 0, g: round2(r?.g ?? 0), people: r?.people.size ?? 0 });
    }
  }

  let busiest: AonReport["busiest"] = null;
  if (found >= BUSIEST_MIN_FINDS) {
    let best = -1;
    for (let h = 0; h <= 21; h++) {
      const n = hours[h] + hours[h + 1] + hours[h + 2];
      if (n > best) { best = n; busiest = { from: h, to: h + 3 }; }
    }
  }

  const people = finds.size;
  return {
    v: 1,
    campaign: reportCampaign(c),
    at: i.nowS,
    since,
    people,
    gFound: round2(gFound),
    dropsFound: found,
    dropsPlaced: i.drops.length,
    dropsLive: live,
    dropsUnfound: unfound,
    costPerPersonG: people ? round2(gFound / people) : null,
    findRate: found + unfound ? found / (found + unfound) : null,
    newPeople,
    returningPeople: [...finds.values()].filter((n) => n >= 2).length,
    days,
    areas: [...areaRows].map(([label, a]) => ({ label, placed: a.placed, found: a.found, g: round2(a.g), people: a.people.size }))
      .sort((a, b) => b.found - a.found || b.placed - a.placed || a.label.localeCompare(b.label)),
    hours,
    busiest,
  };
}

/** The campaign facts a report shows: never the sponsor's address. */
export function reportCampaign(c: AonCampaign): AonReport["campaign"] {
  return {
    id: c.id, name: c.name, description: c.description, color: c.color, ...(c.logo ? { logo: c.logo } : {}),
    status: c.status, createdAt: c.createdAt, startHour: c.startHour, endHour: c.endHour, days: c.days, totalBudgetG: c.totalBudgetG,
  };
}

/** This campaign's drops among all drops: placed by the seeding wallet with its tag, or known to the engine. */
export function campaignDrops(all: Drop[], campaignId: string, seeder: string, known: Set<string>): Drop[] {
  const s = seeder.toLowerCase();
  const t = tag(campaignId);
  return all.filter((d) => d.dropper.toLowerCase() === s && (known.has(d.id.toString()) || d.hint.startsWith(t)));
}

/** Each wallet's first find anywhere, folded to people. */
export function firstFinds(all: Drop[], rootOf: Map<string, string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of all) {
    if (d.status !== DROP_STATUS.Claimed || !d.claimedAt) continue;
    const w = d.claimer.toLowerCase();
    const p = rootOf.get(w) ?? w;
    const prev = out.get(p);
    if (prev === undefined || d.claimedAt < prev) out.set(p, d.claimedAt);
  }
  return out;
}
