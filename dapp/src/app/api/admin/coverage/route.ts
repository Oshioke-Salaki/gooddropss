import { NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis, keys } from "@/lib/redis";
import { fetchAllDrops } from "@/lib/subgraph";
import { gpsToDeg } from "@/lib/utils";
import { coverage, type CoverageHunter, type CoveragePlace } from "@/lib/coverage";
import type { Landmark } from "@/types";

export const runtime = "nodejs";

// GET /api/admin/coverage
// Where players are against where drops are, per ~2 km area (lib/coverage).
// Admin only and read only. Players appear as counts per area, never as
// people or points.
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  try {
    const [rawHunters, drops, landmarkIds] = await Promise.all([
      redis.hgetall<Record<string, string>>(keys.huntersLoc()),
      fetchAllDrops(),
      redis.smembers(keys.landmarksIndex()),
    ]);

    const hunters: CoverageHunter[] = Object.values(rawHunters ?? {}).map((v) => {
      const [lat, lng, ts] = String(v).split(",").map(Number);
      return { lat, lng, ts };
    });

    const rawPlaces = landmarkIds?.length
      ? await redis.mget<(string | Landmark | null)[]>(...landmarkIds.map((id) => keys.landmark(id)))
      : [];
    const places: CoveragePlace[] = rawPlaces
      .map((r) => { try { return typeof r === "string" ? (JSON.parse(r) as Landmark) : r; } catch { return null; } })
      .filter((l): l is Landmark => !!l && l.status === "active")
      .map((l) => ({ name: l.name, lat: l.lat, lng: l.lng }));

    const nowSec = Math.floor(Date.now() / 1000);
    const areas = coverage({
      hunters,
      places,
      nowSec,
      drops: drops.map((d) => ({
        lat: gpsToDeg(d.lat), lng: gpsToDeg(d.lng),
        amountG: Number(d.amount / 10n ** 18n),
        createdAt: Number(d.createdAt), claimedAt: Number(d.claimedAt), expiry: Number(d.expiry), status: Number(d.status),
      })),
    });

    return NextResponse.json(
      {
        generatedAt: nowSec,
        totals: {
          players: hunters.filter((h) => nowSec - h.ts <= 7 * 86_400).length,
          live: areas.reduce((s, a) => s + a.live, 0),
          needs: areas.filter((a) => a.status === "needs").length,
          areas: areas.length,
        },
        areas,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    console.error("[admin/coverage]", e);
    return NextResponse.json({ error: "Couldn't build the coverage view" }, { status: 500 });
  }
}
