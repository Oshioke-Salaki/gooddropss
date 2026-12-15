// What the engine reads about the map, built from data the app already has:
// the drop mirror, the places list and the coverage view. Pure; the server
// wiring (lib/alwaysOn/server) loads each source at most once per run.

import type { Drop } from "@/types";
import { gpsToDeg, parseDropHint } from "@/lib/utils";
import { coverage, type AreaStatus, type CoverageHunter, type CoveragePlace } from "@/lib/coverage";
import type { Candidate } from "@/lib/alwaysOn/placement";
import type { SeederDrop } from "@/lib/alwaysOn/engine";
import { accountId, parseCashbackHint } from "@/lib/cashback/config";

/** Found-before spots older than this are not used: places change. */
export const FOUND_WITHIN_S = 120 * 86_400;

const point = (d: Drop) => ({ lat: gpsToDeg(d.lat), lng: gpsToDeg(d.lng) });
const onMap = (p: { lat: number; lng: number }) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0);

export function liveOnMap(drops: Drop[], nowSec: number): { lat: number; lng: number }[] {
  const out: { lat: number; lng: number }[] = [];
  for (const d of drops) {
    if (d.status !== 0 || d.expiry <= nowSec) continue;
    const p = point(d);
    if (onMap(p)) out.push(p);
  }
  return out;
}

/** Named places, then spots where a public drop was found recently. */
export function candidatesFrom(places: CoveragePlace[], drops: Drop[], nowSec: number): Candidate[] {
  const out: Candidate[] = places.filter(onMap).map((p) => ({ kind: "place" as const, lat: p.lat, lng: p.lng, name: p.name }));
  for (const d of drops) {
    if (d.status !== 1 || nowSec - Number(d.claimedAt) > FOUND_WITHIN_S) continue;
    if (parseDropHint(d.hint).isPrivate) continue; // a private drop's spot was never public
    const p = point(d);
    if (onMap(p)) out.push({ kind: "found", ...p });
  }
  return out;
}

export function cellStatusFrom(hunters: CoverageHunter[], drops: Drop[], places: CoveragePlace[], nowSec: number): Map<string, AreaStatus> {
  const areas = coverage({
    hunters, places, nowSec,
    drops: drops.map((d) => ({
      ...point(d), amountG: Number(d.amount / 10n ** 18n),
      createdAt: Number(d.createdAt), claimedAt: Number(d.claimedAt), expiry: Number(d.expiry), status: Number(d.status),
    })),
  });
  return new Map(areas.map((a) => [a.key, a.status]));
}

/** Drops the seeding wallet made with a campaign tag or a shop cashback tag. */
export function seederDropsFrom(drops: Drop[], seeder: string): SeederDrop[] {
  const s = seeder.toLowerCase();
  const out: SeederDrop[] = [];
  for (const d of drops) {
    if (d.dropper.toLowerCase() !== s) continue;
    const cb = parseCashbackHint(d.hint);
    if (cb) {
      out.push({ id: d.id.toString(), campaignId: accountId(cb.spotId), amount: d.amount, expiry: Number(d.expiry), active: d.status === 0, ref: cb.key });
      continue;
    }
    const cid = parseDropHint(d.hint).campaignId;
    if (!cid) continue;
    out.push({ id: d.id.toString(), campaignId: cid, amount: d.amount, expiry: Number(d.expiry), active: d.status === 0 });
  }
  return out;
}
