import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis, keys } from "@/lib/redis";
import { aonKeys, listCampaigns, type Health, type Kv } from "@/lib/alwaysOn/store";
import { adminAct } from "@/lib/alwaysOn/actions";
import { viewsFor } from "@/lib/alwaysOn/server";
import type { AonCampaign } from "@/lib/alwaysOn/config";
import type { Campaign } from "@/types";

export const runtime = "nodejs";

/** GET /api/admin/aon: every always-on campaign, and the engine's last health record. */
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const kv = redis as unknown as Kv;
  const [list, health] = await Promise.all([listCampaigns(kv), kv.get<Health>(aonKeys.health())]);
  const views = await viewsFor(kv, list.reverse());
  return NextResponse.json({ campaigns: views, health }, { headers: { "Cache-Control": "private, no-store" } });
}

/** The ordinary campaign record the map, drop pages and badges read for [C:id] drops. */
async function mirror(redis: NonNullable<ReturnType<typeof getRedis>>, c: AonCampaign) {
  const rec: Campaign = {
    id: c.id, name: c.name, description: c.description, color: c.color,
    ...(c.logo ? { logo: c.logo } : {}), ownerAddress: c.sponsor, createdAt: c.createdAt,
  };
  await redis.set(keys.campaign(c.id), JSON.stringify(rec));
}

/** POST /api/admin/aon { id, action: approve|reject|pause|resume|end, note? } */
export async function POST(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  let body: { id?: unknown; action?: unknown; note?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request" }, { status: 400 }); }
  const action = body.action;
  if (typeof body.id !== "string" || !["approve", "reject", "pause", "resume", "end"].includes(String(action))) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const r = await adminAct(redis as unknown as Kv, {
    id: body.id, action: action as "approve", note: typeof body.note === "string" ? body.note : undefined,
  }, Math.floor(Date.now() / 1000));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  if (r.campaign.status === "active") await mirror(redis, r.campaign);
  const [view] = await viewsFor(redis as unknown as Kv, [r.campaign]);
  return NextResponse.json({ campaign: view });
}
