import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { getSpot } from "@/lib/spotStore";
import { readSpotPayments } from "@/lib/spotPaymentStore";
import { resolveRoots } from "@/lib/roots";
import { buildDashboard } from "@/lib/merchantDashboard";
import { cashbackView } from "@/lib/cashback/server";

export const runtime = "nodejs";
export const maxDuration = 30;

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * GET /api/spots/[id]/dashboard?owner=0x..: the shop owner's dashboard: sales,
 * customers (people, not wallets) and cashback. Counts only.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owner = (req.nextUrl.searchParams.get("owner") ?? "").toLowerCase();
  if (id.length > 64 || !ADDR_RE.test(owner)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  try {
    const spot = await getSpot(redis, id);
    if (!spot || spot.ownerAddress.toLowerCase() !== owner) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const { payments, count, totalWei } = await readSpotPayments(redis, id, 500);
    const [rootOf, cashback] = await Promise.all([
      resolveRoots([...new Set(payments.map((p) => p.payer.toLowerCase()))]),
      cashbackView(redis, id),
    ]);
    const dashboard = buildDashboard({ payments, totals: { count, totalWei }, rootOf, nowS: Math.floor(Date.now() / 1000) });
    return NextResponse.json({ dashboard, cashback }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[spots/dashboard]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load your numbers." }, { status: 500 });
  }
}
