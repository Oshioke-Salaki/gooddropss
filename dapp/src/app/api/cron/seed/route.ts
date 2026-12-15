import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { runAlwaysOn } from "@/lib/alwaysOn/server";

export const runtime = "nodejs";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed, same as the other crons
  if (req.headers.get("authorization") === `Bearer ${secret}`) return true;
  if (req.headers.get("x-cron-secret") === secret) return true;
  return false;
}

/**
 * GET /api/cron/seed: every 10 minutes. Settles, takes back, refunds and places
 * always-on sponsored drops and shop cashback (lib/alwaysOn/engine, lib/cashback). Does nothing until the
 * seeding wallet is configured. The health record (gd:aon:health) says what
 * each run did and, if money movements are stopped, why.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const r = await runAlwaysOn(redis, 240_000);
    if (!r.ran) return NextResponse.json({ ok: true, skipped: r.reason });
    const h = r.health;
    return NextResponse.json({ ok: true, ready: h.ready, blocked: h.blocked ?? null, campaigns: h.campaigns });
  } catch (e) {
    console.error("[cron/seed]", (e as Error).message);
    return NextResponse.json({ error: "Seeding run failed" }, { status: 500 });
  }
}
