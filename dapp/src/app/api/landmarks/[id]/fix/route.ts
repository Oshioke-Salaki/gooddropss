import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { sessionAddress } from "@/lib/walletSession";
import {
  cleanLandmarkName, isLandmarkCategory, LANDMARK_ID_RE, LANDMARK_NAME_MIN, LANDMARK_NAME_MAX,
} from "@/lib/landmarks";
import { nameProblemHint } from "@/lib/landmarkNames";
import type { Landmark } from "@/types";

export const runtime = "nodejs";

// POST /api/landmarks/[id]/fix — the person who added a place answers a request
// for a better name (Landmark.renameAsk).
//   { action: "rename", name, category? }  gives it a clearer name
//   { action: "remove" }                   takes it off the map (e.g. it's the
//                                          same as a place already there)
// Only for places that were asked about, and only by the wallet that added it,
// proven by the wallet session (one confirmation covers every place).

function parseLandmark(raw: string | Landmark | null): Landmark | null {
  if (raw == null) return null;
  try { return typeof raw === "string" ? (JSON.parse(raw) as Landmark) : raw; }
  catch { return null; }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!LANDMARK_ID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  let body: { action?: string; name?: string; category?: string };
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: "Invalid body" }, { status: 400 }); }

  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  const who = await sessionAddress(redis);
  if (!who) return NextResponse.json({ error: "Confirm it's you first.", code: "no_session" }, { status: 401 });

  try {
    const place = parseLandmark(await redis.get(keys.landmark(id)));
    // Gone already (fixed on another device, or removed by an admin): nothing to do.
    if (!place) return NextResponse.json({ ok: true, gone: true });
    if (place.createdBy !== who.toLowerCase())
      return NextResponse.json({ error: "Only the person who added this place can change it." }, { status: 403 });
    if (!place.renameAsk) return NextResponse.json({ ok: true, landmark: place });

    if (body.action === "remove") {
      await redis.srem(keys.landmarksIndex(), id);
      await redis.del(keys.landmark(id));
      return NextResponse.json({ ok: true, gone: true });
    }

    if (body.action !== "rename") return NextResponse.json({ error: "Invalid action" }, { status: 400 });

    const name = cleanLandmarkName(typeof body.name === "string" ? body.name : "");
    if (name.length < LANDMARK_NAME_MIN || name.length > LANDMARK_NAME_MAX)
      return NextResponse.json({ error: `Use ${LANDMARK_NAME_MIN} to ${LANDMARK_NAME_MAX} characters.` }, { status: 400 });
    if (name.toLowerCase() === place.name.toLowerCase())
      return NextResponse.json({ error: "Try a different name from the one it has now." }, { status: 400 });
    const problem = nameProblemHint(name);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    if (body.category !== undefined && !isLandmarkCategory(body.category))
      return NextResponse.json({ error: "Invalid category" }, { status: 400 });

    const next: Landmark = {
      ...place,
      name,
      ...(body.category ? { category: body.category } : {}),
      updatedAt: Math.floor(Date.now() / 1000),
    };
    delete next.renameAsk;
    await redis.set(keys.landmark(id), JSON.stringify(next));
    return NextResponse.json({ ok: true, landmark: next });
  } catch (e) {
    console.error("[landmarks/fix]", e);
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
  }
}
