import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { clientIp } from "@/lib/eventAuth";
import { overLimit } from "@/lib/referralRateLimit";
import { parseFeedback, saveFeedback } from "@/lib/wrapped/track";

export const runtime = "nodejs";

// POST /api/wrapped/feedback { address, rating: 1-5, text? }
// One rating per wallet (a second replaces the first). Read on /admin/wrapped.
export async function POST(req: NextRequest) {
  const f = parseFeedback(await req.json().catch(() => null), Math.floor(Date.now() / 1000));
  if (!f) return NextResponse.json({ error: "Pick 1 to 5 stars." }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  if (await overLimit(redis, "wrapped-feedback", clientIp(req.headers), 10, 3600))
    return NextResponse.json({ error: "Too many tries. Try again later." }, { status: 429 });
  try {
    await saveFeedback(redis, f);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[wrapped/feedback]", e);
    return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  }
}
