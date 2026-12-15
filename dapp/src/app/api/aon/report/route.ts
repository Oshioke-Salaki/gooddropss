import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { getCampaign, type Kv } from "@/lib/alwaysOn/store";
import { reportFor } from "@/lib/alwaysOn/server";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ID_RE = /^aon[0-9a-z]{4,20}$/;

/** GET /api/aon/report?id=..&owner=0x..: the impact report for one of a sponsor's campaigns. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const owner = (req.nextUrl.searchParams.get("owner") ?? "").toLowerCase();
  if (!ID_RE.test(id) || !ADDR_RE.test(owner)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const kv = redis as unknown as Kv;
  try {
    const c = await getCampaign(kv, id);
    if (!c || c.sponsor !== owner) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    return NextResponse.json({ report: await reportFor(kv, c) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[aon/report]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load the report." }, { status: 500 });
  }
}
