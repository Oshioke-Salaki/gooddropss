import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import type { Kv } from "@/lib/alwaysOn/store";
import { listOffers } from "@/lib/cashback/store";
import { adminAct } from "@/lib/cashback/actions";
import { adminCashbackRows } from "@/lib/cashback/server";

export const runtime = "nodejs";

const SPOT_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** GET /api/admin/cashback: every shop's cashback with its money position. */
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const rows = await adminCashbackRows(redis, await listOffers(redis as unknown as Kv));
    return NextResponse.json({ rows: rows.reverse() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/cashback/get]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load cashback." }, { status: 500 });
  }
}

/** POST /api/admin/cashback { spotId, action: pause|resume|end } */
export async function POST(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  const spotId = typeof body.spotId === "string" && SPOT_RE.test(body.spotId) ? body.spotId : "";
  const action = body.action;
  if (!spotId || !(action === "pause" || action === "resume" || action === "end")) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const r = await adminAct(redis as unknown as Kv, spotId, action, Math.floor(Date.now() / 1000));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
