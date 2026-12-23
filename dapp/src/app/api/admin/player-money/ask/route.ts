import { NextRequest, NextResponse } from "next/server";
import { canLookUp, playerChecker } from "@/lib/ownerOnly";
import { askClaude } from "@/lib/playerMoney/ask";
import { findPlayer, moneyReport } from "@/lib/playerMoney/report";
import { getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const maxDuration = 90;

// POST /api/admin/player-money/ask { who, from? } → Claude's read of the same report
export async function POST(req: NextRequest) {
  const access = await playerChecker();
  if (access instanceof NextResponse) return access;
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  try {
    const address = await findPlayer(redis, String(body.who ?? ""));
    if (!address) return NextResponse.json({ error: "No player found." }, { status: 404 });
    if (!(await canLookUp(access.viewer, address))) return NextResponse.json({ error: "The owner's own money is private." }, { status: 403 });
    const r = await askClaude(redis, await moneyReport(redis, address, typeof body.from === "string" ? body.from : null));
    return r.ok ? NextResponse.json(r.opinion) : NextResponse.json({ error: r.error }, { status: 502 });
  } catch (e) {
    console.error("[player-money] ask", e);
    return NextResponse.json({ error: "Couldn't check this player. Try again." }, { status: 502 });
  }
}
