// Asking a player to rename the places they added whose names don't help anyone
// (Landmark.renameAsk). Pure helpers; the sheet and card live in
// components/places, the storage in hooks/usePlacesToFix.

import { haversineDistance } from "@/lib/utils";
import type { Landmark } from "@/types";

/** Nearby places offered as one-tap names, and drawn on the little map. */
export const NEARBY_NAME_M = 400;
/** A new name that matches a place this close is the same place. */
export const SAME_PLACE_M = 150;
/** After "Later", the card stays away this long. */
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

/** This player's live places that were asked about, oldest first. */
export function placesToFix(landmarks: Landmark[], address: string | undefined, done: ReadonlySet<string>): Landmark[] {
  if (!address) return [];
  const me = address.toLowerCase();
  return landmarks
    .filter((l) => l.status === "active" && !!l.renameAsk && l.createdBy === me && !done.has(l.id))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Good places near this one (none that are themselves waiting for a name), closest first. */
export function nearbyPlaces(place: Landmark, landmarks: Landmark[], radiusM = NEARBY_NAME_M, max = 3): Landmark[] {
  return landmarks
    .filter((l) => l.id !== place.id && l.status === "active" && !l.renameAsk)
    .map((l) => ({ l, d: haversineDistance(place.lat, place.lng, l.lat, l.lng) }))
    .filter((x) => x.d <= radiusM)
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((x) => x.l);
}

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * The place already on the map that this new name points at, if any: same name,
 * very close by. Then there's nothing to rename: the player's copy can go and
 * the existing one stays.
 */
export function sameAs(place: Landmark, newName: string, landmarks: Landmark[]): Landmark | null {
  const want = squash(newName);
  if (!want) return null;
  return landmarks.find((l) =>
    l.id !== place.id && l.status === "active" && squash(l.name) === want &&
    haversineDistance(place.lat, place.lng, l.lat, l.lng) <= SAME_PLACE_M,
  ) ?? null;
}

/** "120 m" / "1.2 km", for the line under the map. */
export function shortDistance(m: number): string {
  return m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}
