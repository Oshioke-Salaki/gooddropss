import { NextRequest, NextResponse } from "next/server";
import { gasWallet } from "@/lib/gasServer/config";
import { healTwice } from "@/lib/gasServer/heal";
import { db, waiting } from "@/lib/gasServer/store";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/cron/gas: every 5 minutes. Clears anything our gas server sent and
// lost sight of, for when no player comes along to trigger it. One storage read
// when there's nothing to do, and none at all until the gas wallet is set up.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const account = gasWallet();
  if (!account) return NextResponse.json({ ok: true, skipped: "not set up" });
  try {
    const d = db();
    const before = (await waiting(d, account.address)).length;
    if (before) await healTwice(d, account);
    return NextResponse.json({ ok: true, waiting: before });
  } catch {
    return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  }
}
