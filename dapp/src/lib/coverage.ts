// Where players are, against where drops are: for the admin "Coverage" view.
//
// Two signals of demand, because neither alone is enough:
//   live     opt-in players' coarse locations (the "drops near me" alert
//            list), seen in the last week;
//   proven   finds in the last 30 days, and how fast they happened: a drop
//            found in minutes means hungry hunters nearby.
// Against supply: drops live now, and drops that expired unfound (more drops
// than players). The map is cut into ~2 km squares; each gets a status and a
// gap score so the list leads with "players here, nothing to find".
//
// Counts only, never who: players are reduced to a number per square.

export interface CoverageHunter { lat: number; lng: number; ts: number }
export interface CoverageDrop {
  lat: number; lng: number;        // degrees (0,0 = private: skipped)
  amountG: number;
  createdAt: number; claimedAt: number; expiry: number;
  status: number;                  // 0 active, 1 claimed, 2 taken back
}
export interface CoveragePlace { name: string; lat: number; lng: number }

export type AreaStatus = "needs" | "low" | "oversupplied" | "healthy";

export interface Area {
  key: string;
  lat: number; lng: number;        // centre of what's in it
  label: string;                   // nearest named place, or coordinates
  players: number;                 // opt-in players seen in the last 7 days
  finds: number;                   // finds in the last 30 days
  medianFindMins: number | null;
  expiredUnfound: number;          // drops that expired unfound in the last 30 days
  live: number;                    // drops claimable now
  liveG: number;
  status: AreaStatus;
  gap: number;                     // higher = more need, for sorting
}

export const CELL_DEG = 0.02;      // ~2.2 km at the equator
const DAY = 86_400;
const PLAYER_WINDOW = 7 * DAY;
const HISTORY_WINDOW = 30 * DAY;
const LABEL_WITHIN_M = 3000;

export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000, r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const cellOf = (lat: number, lng: number) => `${Math.floor(lat / CELL_DEG)}:${Math.floor(lng / CELL_DEG)}`;
const isPrivate = (lat: number, lng: number) => lat === 0 && lng === 0;

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Demand: live players count most; recent finds and fast finds add to it. */
export function demandOf(a: Pick<Area, "players" | "finds" | "medianFindMins">): number {
  const speed = a.medianFindMins !== null && a.medianFindMins <= 60 ? 2 : 0;
  return a.players * 3 + a.finds + speed;
}

export function statusOf(a: Pick<Area, "players" | "finds" | "medianFindMins" | "live" | "expiredUnfound">): AreaStatus {
  const demand = demandOf(a);
  if (a.live === 0 && demand >= 3) return "needs";
  if (a.expiredUnfound >= 3 && a.expiredUnfound > a.finds) return "oversupplied";
  if (a.live > 0 && demand >= 6 * a.live) return "low";
  return "healthy";
}

export function coverage(
  { hunters, drops, places, nowSec }: { hunters: CoverageHunter[]; drops: CoverageDrop[]; places: CoveragePlace[]; nowSec: number },
): Area[] {
  type Acc = { pts: { lat: number; lng: number }[]; players: number; finds: number; findMins: number[]; expired: number; live: number; liveG: number };
  const cells = new Map<string, Acc>();
  const at = (lat: number, lng: number) => {
    const k = cellOf(lat, lng);
    let c = cells.get(k);
    if (!c) { c = { pts: [], players: 0, finds: 0, findMins: [], expired: 0, live: 0, liveG: 0 }; cells.set(k, c); }
    c.pts.push({ lat, lng });
    return c;
  };

  for (const h of hunters) {
    if (!Number.isFinite(h.lat) || !Number.isFinite(h.lng) || nowSec - h.ts > PLAYER_WINDOW) continue;
    at(h.lat, h.lng).players++;
  }
  for (const d of drops) {
    if (isPrivate(d.lat, d.lng)) continue;
    if (d.status === 0 && d.expiry > nowSec) {
      const c = at(d.lat, d.lng); c.live++; c.liveG += d.amountG;
    } else if (d.status === 1 && d.claimedAt > 0 && nowSec - d.claimedAt <= HISTORY_WINDOW) {
      const c = at(d.lat, d.lng); c.finds++;
      if (d.createdAt > 0 && d.claimedAt >= d.createdAt) c.findMins.push((d.claimedAt - d.createdAt) / 60);
    } else if (d.status !== 1 && d.expiry <= nowSec && nowSec - d.expiry <= HISTORY_WINDOW) {
      at(d.lat, d.lng).expired++;
    }
  }

  const areas: Area[] = [];
  for (const [key, c] of cells) {
    const lat = c.pts.reduce((s, p) => s + p.lat, 0) / c.pts.length;
    const lng = c.pts.reduce((s, p) => s + p.lng, 0) / c.pts.length;
    let label = `${lat.toFixed(3)}, ${lng.toFixed(3)}`, best = LABEL_WITHIN_M;
    for (const p of places) {
      const d = haversineM({ lat, lng }, p);
      if (d < best) { best = d; label = p.name; }
    }
    const base = { players: c.players, finds: c.finds, medianFindMins: median(c.findMins), live: c.live, expiredUnfound: c.expired };
    const status = statusOf(base);
    const demand = demandOf(base);
    areas.push({
      key, lat, lng, label, ...base, liveG: c.liveG, status,
      gap: Math.round((demand / (1 + c.live * 2) - (status === "oversupplied" ? c.expired : 0)) * 10) / 10,
    });
  }
  const order: Record<AreaStatus, number> = { needs: 0, low: 1, oversupplied: 2, healthy: 3 };
  return areas.sort((a, b) => order[a.status] - order[b.status] || b.gap - a.gap);
}
