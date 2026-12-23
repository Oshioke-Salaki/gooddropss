import { NextRequest, NextResponse } from "next/server";
import { isBanned } from "@/lib/bans";
import { canLookUp, playerChecker } from "@/lib/ownerOnly";
import { findPlayer, moneyReport, recentlySent } from "@/lib/playerMoney/report";
import { getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "private, no-store" };

// GET /api/admin/player-money              → players the team sent G$ to lately
// GET /api/admin/player-money?who=&from=   → one player's money (`from`: judge this transfer instead of the last top-up)
export async function GET(req: NextRequest) {
  const access = await playerChecker();
  if (access instanceof NextResponse) return access;
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const q = new URL(req.url).searchParams;
  const who = q.get("who");
  try {
    if (!who) return NextResponse.json({ sent: await recentlySent(redis) }, { headers: NO_STORE });
    const address = await findPlayer(redis, who);
    if (!address) return NextResponse.json({ error: "No player found. Check the address or username." }, { status: 404 });
    if (!(await canLookUp(access.viewer, address))) return NextResponse.json({ error: "The owner's own money is private." }, { status: 403 });
    const report = await moneyReport(redis, address, q.get("from"));
    // The report is kept for 30 seconds; a pause must show at once.
    return NextResponse.json({ ...report, paused: await isBanned(redis, report.root) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[player-money]", e);
    return NextResponse.json({ error: "Couldn't read all of their G$ history, so nothing is shown. Try again." }, { status: 502 });
  }
}
