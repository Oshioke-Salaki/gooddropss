// Where a batch of sponsored drops goes. Pure.
//
// Only real spots: named places on the map, and spots where drops were found
// before (proof people can reach them). Never a random point, which could land
// in a river or someone's compound. Spots in areas the Coverage view says need
// drops are favoured; oversupplied ones are mostly avoided. No drop lands
// within MIN_GAP_M of a live drop or of another in the same batch, and each is
// nudged a few metres so repeats of a spot don't stack on one point.

import type { Area } from "@/lib/alwaysOn/config";
import { haversineM, cellOf, type AreaStatus } from "@/lib/coverage";

export const MIN_GAP_M = 120;
const JITTER_MIN_M = 10, JITTER_MAX_M = 35;
/** A place name can label a found-before spot this close to it. */
const NAME_WITHIN_M = 400;

export interface Candidate {
  lat: number;
  lng: number;
  /** Named place on the map, or a spot where a drop was found before. */
  kind: "place" | "found";
  name?: string;
}

/** clue names the nearest place; area is the sponsor's area it falls in (batches share one clue, so the engine groups by area). */
export interface Pick { lat: number; lng: number; clue: string; area: string }

const WEIGHT: Record<AreaStatus | "unknown", number> = { needs: 4, low: 2.5, healthy: 1, unknown: 1, oversupplied: 0.25 };

/** A small seeded generator, so a run can be replayed exactly in tests. */
export function rng(seed: number): () => number {
  let s = (Math.floor(Math.abs(seed)) % 2147483646) + 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function insideAny(p: { lat: number; lng: number }, areas: Area[]): Area | null {
  for (const a of areas) if (haversineM(p, a) <= a.radiusM) return a;
  return null;
}

function nudge(p: { lat: number; lng: number }, r: () => number): { lat: number; lng: number } {
  const d = JITTER_MIN_M + r() * (JITTER_MAX_M - JITTER_MIN_M);
  const th = r() * 2 * Math.PI;
  const dLat = (d * Math.cos(th)) / 111_320;
  const dLng = (d * Math.sin(th)) / (111_320 * Math.max(Math.cos((p.lat * Math.PI) / 180), 0.01));
  return { lat: +(p.lat + dLat).toFixed(6), lng: +(p.lng + dLng).toFixed(6) };
}

function clueFor(c: Candidate, area: Area, places: Candidate[]): string {
  if (c.kind === "place" && c.name) return `Near ${c.name}`;
  let best: Candidate | null = null, bestM = Infinity;
  for (const p of places) {
    if (!p.name) continue;
    const m = haversineM(c, p);
    if (m < bestM && m <= NAME_WITHIN_M) { best = p; bestM = m; }
  }
  return best ? `Near ${best.name}` : `Somewhere in ${area.label}`;
}

export function pickSpots(args: {
  areas: Area[];
  candidates: Candidate[];
  /** Every live drop on the map, any dropper. */
  live: { lat: number; lng: number }[];
  /** Coverage status per ~2 km cell key (lib/coverage cellOf). */
  cellStatus: Map<string, AreaStatus>;
  count: number;
  rand: () => number;
}): Pick[] {
  const { areas, live, cellStatus, rand } = args;
  if (args.count < 1 || areas.length === 0) return [];

  const places = args.candidates.filter((c) => c.kind === "place");
  type Pool = { c: Candidate; area: Area; w: number };
  const pool: Pool[] = [];
  const dedupe = new Set<string>();
  for (const c of args.candidates) {
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng) || (c.lat === 0 && c.lng === 0)) continue;
    const area = insideAny(c, areas);
    if (!area) continue;
    const k = `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
    if (dedupe.has(k)) continue;
    dedupe.add(k);
    if (live.some((d) => haversineM(c, d) < MIN_GAP_M)) continue;
    const st = cellStatus.get(cellOf(c.lat, c.lng)) ?? "unknown";
    // Named places read better as clues, so they get a small edge.
    pool.push({ c, area, w: WEIGHT[st] * (c.kind === "place" ? 1.2 : 1) });
  }

  const out: Pick[] = [];
  const chosen: { lat: number; lng: number }[] = [];
  while (out.length < args.count && pool.length) {
    const total = pool.reduce((s, p) => s + p.w, 0);
    let x = rand() * total, i = 0;
    for (; i < pool.length - 1; i++) { x -= pool[i].w; if (x <= 0) break; }
    const [p] = pool.splice(i, 1);
    if (chosen.some((q) => haversineM(p.c, q) < MIN_GAP_M)) continue;
    chosen.push(p.c);
    const at = nudge(p.c, rand);
    out.push({ ...at, clue: clueFor(p.c, p.area, places), area: p.area.label });
  }
  return out;
}
