import type { LatLng, Spot } from "@/types";
import { haversineDistance } from "@/lib/utils";
import { isSpotActive } from "@/lib/spotStatus";

// "Spend it nearby": after a claim, the closest shops that take G$.
//
// The claim spot is where the hunter is standing (a claim needs them within
// 100 m of the drop), so it stands in for their location without a fresh GPS
// read. Shared with the pay sheet: PAY_RADIUS_M is how close a customer must
// be before a shop's payment unlocks.

/** How close a customer must be to pay: generous enough for GPS drift indoors,
 *  tight enough that a payment still means real foot traffic for the shop. */
export const PAY_RADIUS_M = 150;
/** Shops further than this aren't "nearby" after a claim. */
export const SPEND_RADIUS_M = 5_000;
/** How many shops the panel lists. */
export const SPEND_MAX = 3;

export interface NearbyShop {
  spot: Spot;
  distanceM: number;
  /** Close enough that the pay sheet will let them pay right away. */
  payHere: boolean;
}

export function spendNearby(
  spots: readonly Spot[],
  from: LatLng | null | undefined,
  opts: { radiusM?: number; max?: number } = {},
): NearbyShop[] {
  if (!from || !Number.isFinite(from.lat) || !Number.isFinite(from.lng)) return [];
  const radiusM = opts.radiusM ?? SPEND_RADIUS_M;
  const max = opts.max ?? SPEND_MAX;
  const seen = new Set<string>();
  const out: NearbyShop[] = [];
  for (const spot of spots) {
    if (!spot || seen.has(spot.id) || !isSpotActive(spot)) continue;
    if (!Number.isFinite(spot.lat) || !Number.isFinite(spot.lng)) continue;
    if (spot.lat === 0 && spot.lng === 0) continue;
    const distanceM = haversineDistance(from.lat, from.lng, spot.lat, spot.lng);
    if (!(distanceM <= radiusM)) continue;
    seen.add(spot.id);
    out.push({ spot, distanceM, payHere: distanceM <= PAY_RADIUS_M });
  }
  out.sort((a, b) => a.distanceM - b.distanceM || a.spot.name.localeCompare(b.spot.name));
  return out.slice(0, Math.max(0, max));
}

/** The line under a shop's name: where it is, else what it is. */
export function shopSubline(spot: Spot): string {
  const place = spot.placeName?.trim();
  if (place) return place;
  const c = spot.category?.trim();
  return c ? c.charAt(0).toUpperCase() + c.slice(1) : "Shop";
}
