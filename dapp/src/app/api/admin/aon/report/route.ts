import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import { getCampaign, type Kv } from "@/lib/alwaysOn/store";
import { reportFor } from "@/lib/alwaysOn/server";

export const runtime = "nodejs";

/** GET /api/admin/aon/report?id=..: any campaign's impact report, for admins. */
export async function GET(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^aon[0-9a-z]{4,20}$/.test(id)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const kv = redis as unknown as Kv;
  try {
    const c = await getCampaign(kv, id);
    if (!c) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    return NextResponse.json({ report: await reportFor(kv, c), shareToken: c.shareToken ?? null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/aon/report]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load the report" }, { status: 500 });
  }
}
