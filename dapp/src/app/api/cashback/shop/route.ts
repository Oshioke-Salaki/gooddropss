import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import type { Kv } from "@/lib/alwaysOn/store";
import { getOffer } from "@/lib/cashback/store";
import { cashbackFor } from "@/lib/cashback/server";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const SPOT_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * GET /api/cashback/shop?spotId=..[&address=0x..]: what a customer sees on a
 * shop's sheet: the shop's cashback offer, and their own cashback there.
 */
export async function GET(req: NextRequest) {
  const spotId = req.nextUrl.searchParams.get("spotId") ?? "";
  const address = (req.nextUrl.searchParams.get("address") ?? "").toLowerCase();
  if (!SPOT_RE.test(spotId) || (address && !ADDR_RE.test(address))) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const o = await getOffer(redis as unknown as Kv, spotId);
    const offer = o && o.status === "active" ? { percent: o.percent, capG: o.capG, minPaymentG: o.minPaymentG } : null;
    const mine = address ? await cashbackFor(redis, await resolveIdentityRoot(address), spotId, 10) : [];
    // Only what's still worth showing: on its way, waiting or ready.
    const open = mine.filter((m) => m.state === "preparing" || m.state === "waiting" || m.state === "ready");
    return NextResponse.json({ offer, mine: open }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[cashback/shop]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load cashback." }, { status: 500 });
  }
}
