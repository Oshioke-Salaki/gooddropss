import { NextResponse } from "next/server";
import { nairaPerDollar, topUpEnabled } from "@/lib/topupServer";

export const runtime = "nodejs";

// GET /api/topup/rate → { nairaPerDollar } at GoodCash's own rate, so Add money
// can take the amount in dollars and show the naira to pay. Cached 5 minutes on
// the server; the browser may keep it a minute.
export async function GET() {
  if (!topUpEnabled()) return NextResponse.json({ error: "Adding money isn't available yet.", code: "not_enabled" }, { status: 404 });
  const rate = await nairaPerDollar();
  if (!rate) return NextResponse.json({ error: "Couldn't get today's dollar rate.", code: "unavailable" }, { status: 503 });
  return NextResponse.json({ nairaPerDollar: rate }, { headers: { "Cache-Control": "private, max-age=60" } });
}
