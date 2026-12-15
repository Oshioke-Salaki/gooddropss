// Always-on sponsored drops: what a sponsor sets up, and the checks on it.
//
// A sponsor approves a G$ spending limit from their own wallet. The seeding
// wallet pulls only what each scheduled batch needs, places drops inside the
// sponsor's areas, takes back the ones nobody found and reuses them, and
// refunds whatever it still holds when the sponsor withdraws. Only G$ that
// hunters claim counts as spent. See lib/alwaysOn/{schedule,placement,ledger}.
//
// Pure and client-safe: the portal and the API validate with the same code.

import { keccak256, toBytes } from "viem";
import { CITIES } from "@/lib/cities";

export type AreaSpec =
  | { kind: "city"; cityId: string }
  | { kind: "circle"; lat: number; lng: number; radiusM: number; label: string };

/** A resolved area: always a circle, with a name to show and to write clues with. */
export interface Area { lat: number; lng: number; radiusM: number; label: string }

export type AonStatus = "pending" | "active" | "paused" | "ended" | "rejected";

/** What the sponsor chooses. Amounts are whole G$. Hours are Lagos time (UTC+1). */
export interface AonSettings {
  name: string;
  description: string;
  color: string;
  logo?: string;
  areas: AreaSpec[];
  /** Days drops go out, 0 = Sunday ... 6 = Saturday (Lagos time). */
  days: number[];
  /** Window drops go out in, Lagos time: [startHour, endHour). */
  startHour: number;
  endHour: number;
  minDropG: number;
  maxDropG: number;
  /** Most G$ placed in a day. */
  dailyCapG: number;
  /** Most drops on the map at once for this campaign. */
  maxLive: number;
  /** How long each drop stays before it's taken back. */
  dropHours: number;
  /** Most G$ hunters can win from this campaign in total. */
  totalBudgetG: number;
}

export interface AonCampaign extends AonSettings {
  id: string;
  sponsor: string;          // lowercase address that approved the budget
  status: AonStatus;
  createdAt: number;
  updatedAt: number;
  /** Why an admin rejected or paused it, shown to the sponsor. */
  note?: string;
  /** Who paused it: a sponsor can't resume what an admin paused. */
  pausedBy?: "sponsor" | "admin";
  /** The impact report's share link, while the sponsor shares it. */
  shareToken?: string;
}

export const LIMITS = {
  nameMin: 2, nameMax: 60, descMax: 280, logoMax: 300, labelMin: 2, labelMax: 48,
  areasMax: 5, circleMinM: 300, circleMaxM: 5_000,
  minWindowHours: 2,
  maxLiveMin: 1, maxLiveMax: 100,
  dropHoursMin: 2, dropHoursMax: 72,
  dailyCapMax: 1_000_000, totalBudgetMax: 10_000_000,
  /** Drop size the contract allows unless the chain says otherwise. */
  contractMinG: 1, contractMaxG: 500,
} as const;

export const DEFAULTS: AonSettings = {
  name: "", description: "", color: "#2727E2",
  areas: [],
  days: [0, 1, 2, 3, 4, 5, 6],
  startHour: 8, endHour: 20,
  minDropG: 20, maxDropG: 100,
  dailyCapG: 2_000,
  maxLive: 20,
  dropHours: 24,
  totalBudgetG: 30_000,
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);

export function resolveArea(a: AreaSpec): Area | null {
  if (a.kind === "city") {
    const c = CITIES.find((x) => x.id === a.cityId);
    return c ? { lat: c.lat, lng: c.lng, radiusM: c.km * 1000, label: c.name } : null;
  }
  return { lat: a.lat, lng: a.lng, radiusM: a.radiusM, label: a.label };
}

/** Average drop size, for estimates shown to the sponsor. */
export function avgDropG(s: Pick<AonSettings, "minDropG" | "maxDropG">): number {
  return (s.minDropG + s.maxDropG) / 2;
}

/** About how many drops a day and how many days the budget lasts if every drop is found. */
export function estimate(s: AonSettings): { dropsPerDay: number; daysOfBudget: number; activeDaysPerWeek: number } {
  const dropsPerDay = Math.max(1, Math.floor(s.dailyCapG / Math.max(1, avgDropG(s))));
  const daysOfBudget = Math.max(1, Math.ceil(s.totalBudgetG / Math.max(1, s.dailyCapG)));
  return { dropsPerDay, daysOfBudget, activeDaysPerWeek: new Set(s.days).size };
}

/**
 * Check and tidy a sponsor's settings. Returns the cleaned settings, or the
 * first problem in words a sponsor can act on. `bounds` is the drop size the
 * contract allows today (read from the chain by the server).
 */
export function validateSettings(
  raw: unknown,
  bounds: { minG: number; maxG: number } = { minG: LIMITS.contractMinG, maxG: LIMITS.contractMaxG },
): { ok: true; settings: AonSettings } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Missing campaign details." };
  const r = raw as Record<string, unknown>;

  const name = typeof r.name === "string" ? r.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < LIMITS.nameMin || name.length > LIMITS.nameMax) return { ok: false, error: `Name must be ${LIMITS.nameMin} to ${LIMITS.nameMax} characters.` };
  const description = typeof r.description === "string" ? r.description.trim() : "";
  if (description.length > LIMITS.descMax) return { ok: false, error: `Description can be up to ${LIMITS.descMax} characters.` };
  const color = typeof r.color === "string" && HEX_RE.test(r.color) ? r.color : DEFAULTS.color;
  let logo: string | undefined;
  if (typeof r.logo === "string" && r.logo.trim()) {
    const l = r.logo.trim();
    if (l.length > LIMITS.logoMax || !/^https:\/\/[^\s]+$/.test(l)) return { ok: false, error: "Logo must be an https link." };
    logo = l;
  }

  if (!Array.isArray(r.areas) || r.areas.length === 0) return { ok: false, error: "Pick at least one area." };
  if (r.areas.length > LIMITS.areasMax) return { ok: false, error: `Pick up to ${LIMITS.areasMax} areas.` };
  const areas: AreaSpec[] = [];
  const seen = new Set<string>();
  for (const a of r.areas as Record<string, unknown>[]) {
    if (a?.kind === "city") {
      const id = String(a.cityId ?? "");
      if (!CITIES.some((c) => c.id === id)) return { ok: false, error: "One of the cities isn't on our list." };
      if (seen.has(`c:${id}`)) continue;
      seen.add(`c:${id}`);
      areas.push({ kind: "city", cityId: id });
    } else if (a?.kind === "circle") {
      const lat = Number(a.lat), lng = Number(a.lng), radiusM = Math.round(Number(a.radiusM));
      const label = typeof a.label === "string" ? a.label.trim().replace(/\s+/g, " ") : "";
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
        return { ok: false, error: "One of the neighbourhoods has no location. Pick it on the map again." };
      }
      if (!(radiusM >= LIMITS.circleMinM && radiusM <= LIMITS.circleMaxM)) {
        return { ok: false, error: `A neighbourhood's radius must be ${LIMITS.circleMinM / 1000} to ${LIMITS.circleMaxM / 1000} km.` };
      }
      if (label.length < LIMITS.labelMin || label.length > LIMITS.labelMax) return { ok: false, error: "Give each neighbourhood a short name." };
      const k = `p:${lat.toFixed(4)},${lng.toFixed(4)},${radiusM}`;
      if (seen.has(k)) continue;
      seen.add(k);
      areas.push({ kind: "circle", lat: +lat.toFixed(6), lng: +lng.toFixed(6), radiusM, label });
    } else {
      return { ok: false, error: "Unknown kind of area." };
    }
  }

  if (!Array.isArray(r.days)) return { ok: false, error: "Pick the days drops go out." };
  const days = [...new Set((r.days as unknown[]).filter(isInt).filter((d) => d >= 0 && d <= 6))].sort();
  if (days.length === 0) return { ok: false, error: "Pick at least one day." };

  const startHour = r.startHour, endHour = r.endHour;
  if (!isInt(startHour) || !isInt(endHour) || startHour < 0 || endHour > 24 || endHour <= startHour) {
    return { ok: false, error: "Drops must start before they end, between 00:00 and 24:00." };
  }
  if (endHour - startHour < LIMITS.minWindowHours) return { ok: false, error: `Give drops at least ${LIMITS.minWindowHours} hours a day.` };

  const { minDropG, maxDropG, dailyCapG, maxLive, dropHours, totalBudgetG } = r;
  if (!isInt(minDropG) || !isInt(maxDropG)) return { ok: false, error: "Drop sizes must be whole G$." };
  if (minDropG < bounds.minG) return { ok: false, error: `The smallest drop can be ${bounds.minG} G$.` };
  if (maxDropG > bounds.maxG) return { ok: false, error: `The largest drop can be ${bounds.maxG.toLocaleString("en")} G$.` };
  if (minDropG > maxDropG) return { ok: false, error: "The smallest drop can't be bigger than the largest." };
  if (!isInt(dailyCapG) || dailyCapG < minDropG) return { ok: false, error: "The daily limit must cover at least one drop." };
  if (dailyCapG > LIMITS.dailyCapMax) return { ok: false, error: `The daily limit can be up to ${LIMITS.dailyCapMax.toLocaleString("en")} G$.` };
  if (!isInt(maxLive) || maxLive < LIMITS.maxLiveMin || maxLive > LIMITS.maxLiveMax) return { ok: false, error: `Drops on the map at once must be ${LIMITS.maxLiveMin} to ${LIMITS.maxLiveMax}.` };
  if (!isInt(dropHours) || dropHours < LIMITS.dropHoursMin || dropHours > LIMITS.dropHoursMax) return { ok: false, error: `Each drop can stay ${LIMITS.dropHoursMin} to ${LIMITS.dropHoursMax} hours.` };
  if (!isInt(totalBudgetG) || totalBudgetG < dailyCapG) return { ok: false, error: "The total budget must cover at least one day." };
  if (totalBudgetG > LIMITS.totalBudgetMax) return { ok: false, error: `The total budget can be up to ${LIMITS.totalBudgetMax.toLocaleString("en")} G$.` };

  return {
    ok: true,
    settings: {
      name, description, color, ...(logo ? { logo } : {}), areas, days, startHour, endHour,
      minDropG, maxDropG, dailyCapG, maxLive, dropHours, totalBudgetG,
    },
  };
}

/** Short fingerprint of the settings, for the sponsor to sign. Key order is fixed. */
export function settingsDigest(s: AonSettings | null): string {
  if (!s) return "none";
  const canonical = JSON.stringify([
    s.name, s.description, s.color, s.logo ?? "",
    s.areas.map((a) => (a.kind === "city" ? ["c", a.cityId] : ["p", a.lat, a.lng, a.radiusM, a.label])),
    s.days, s.startHour, s.endHour, s.minDropG, s.maxDropG, s.dailyCapG, s.maxLive, s.dropHours, s.totalBudgetG,
  ]);
  return keccak256(toBytes(canonical)).slice(0, 18);
}

export type AonAction = "create" | "update" | "pause" | "resume" | "withdraw" | "share" | "unshare";

/** What the sponsor's wallet signs. Bound to the action, campaign, content and time. */
export function aonMessage(action: AonAction, campaignId: string, timestamp: number, digest: string): string {
  return [
    "GoodDrops always-on campaign",
    `Action: ${action}`,
    `Campaign: ${campaignId}`,
    `Content: ${digest}`,
    `Time: ${timestamp}`,
  ].join("\n");
}
