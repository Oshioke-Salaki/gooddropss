import type { Landmark, LandmarkCategory, LandmarkRenameReason } from "@/types";
import {
  cleanLandmarkName, landmarkCreateMessage, landmarkActionMessage, newLandmarkId,
} from "@/lib/landmarks";

type SignFn = (message: string) => Promise<string>;

async function parse(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * Create a landmark. Signs with the admin wallet. CRITICAL: the name is cleaned
 * BEFORE signing so the client's signed message is byte-identical to what the
 * server rebuilds (it cleans again) — otherwise signature recovery would fail.
 */
export async function createLandmark(
  sign: SignFn,
  data: {
    name: string; category: LandmarkCategory; lat: number; lng: number; note?: string;
    /** Where a suggesting player is now; the server checks the pin is near it. */
    from?: { lat: number; lng: number };
  },
): Promise<Landmark> {
  const id = newLandmarkId();
  const name = cleanLandmarkName(data.name);
  const timestamp = Date.now();
  const signature = await sign(
    landmarkCreateMessage({ id, name, category: data.category, lat: data.lat, lng: data.lng, timestamp }),
  );
  const res = await fetch("/api/landmarks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id, name, category: data.category, lat: data.lat, lng: data.lng,
      note: data.note, from: data.from, signature, timestamp,
    }),
  });
  const body = await parse(res);
  if (!res.ok) throw new Error((body.error as string) ?? "Could not save landmark");
  return body.landmark as Landmark;
}

export async function updateLandmark(
  sign: SignFn,
  id: string,
  changes: {
    name?: string; category?: LandmarkCategory; note?: string; status?: "active" | "hidden";
    renameAsk?: LandmarkRenameReason | null;
  },
): Promise<Landmark> {
  const timestamp = Date.now();
  const signature = await sign(landmarkActionMessage("update", id, timestamp));
  const res = await fetch(`/api/landmarks/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...changes, signature, timestamp }),
  });
  const body = await parse(res);
  if (!res.ok) throw new Error((body.error as string) ?? "Could not update landmark");
  return body.landmark as Landmark;
}

export async function deleteLandmark(sign: SignFn, id: string): Promise<void> {
  const timestamp = Date.now();
  const signature = await sign(landmarkActionMessage("delete", id, timestamp));
  const res = await fetch(`/api/landmarks/${id}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signature, timestamp }),
  });
  const body = await parse(res);
  if (!res.ok) throw new Error((body.error as string) ?? "Could not delete landmark");
}

export class NeedsSessionError extends Error {}

/**
 * The person who added a place answers a request for a better name: rename it,
 * or remove it. Rides the wallet session; throws NeedsSessionError without one.
 * Resolves to the updated place, or null when it's gone from the map.
 */
export async function fixLandmark(
  id: string,
  change: { action: "rename"; name: string; category?: LandmarkCategory } | { action: "remove" },
): Promise<Landmark | null> {
  const res = await fetch(`/api/landmarks/${id}/fix`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change.action === "rename" ? { ...change, name: cleanLandmarkName(change.name) } : change),
  });
  const body = await parse(res);
  if (res.status === 401 && body.code === "no_session") throw new NeedsSessionError(String(body.error));
  if (!res.ok) throw new Error((body.error as string) ?? "Couldn't save. Try again.");
  return body.gone ? null : (body.landmark as Landmark);
}
