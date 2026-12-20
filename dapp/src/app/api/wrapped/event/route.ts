import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { clientIp } from "@/lib/eventAuth";
import { overLimit } from "@/lib/referralRateLimit";
import { parseEvent, recordEvent } from "@/lib/wrapped/track";

export const runtime = "nodejs";

// POST /api/wrapped/event { kind: "open" | "view" | "finish" | "share", address }
// Counts for the admin page. Never fails the story: errors answer 204 too.
export async function POST(req: NextRequest) {
  const e = parseEvent(await req.json().catch(() => null));
  if (!e) return NextResponse.json({ error: "bad event" }, { status: 400 });
  const redis = getRedis();
  if (!redis) return new NextResponse(null, { status: 204 });
  try {
    if (await overLimit(redis, "wrapped-event", clientIp(req.headers), 120, 3600)) return new NextResponse(null, { status: 204 });
    await recordEvent(redis, e);
  } catch (err) {
    console.error("[wrapped/event]", err);
  }
  return new NextResponse(null, { status: 204 });
}
