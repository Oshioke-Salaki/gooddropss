import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { STREAK_WEEKS } from "@/lib/huntStreak";
import { parseStreakReward, type StreakReward } from "@/lib/streakReward";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

// GET /api/comp/streak/reward?address=0x… — public, read-only.
// The hunt streak rewards this person has been paid, newest first, so the app
// can say "you got paid" once. Payments are public on chain; nothing else is shared.
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address") ?? "";
  if (!ADDR_RE.test(address)) return NextResponse.json({ ok: false, error: "Bad address" }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ ok: true, rewards: [] });
  try {
    const root = await resolveIdentityRoot(address.toLowerCase());
    // A re-verified identity is paid under its bound account, as in the streak count.
    const acct = (await redis.get<string>(keys.refAccount(root)))?.toLowerCase();
    const ids = [...new Set([root, acct].filter(Boolean) as string[])];
    const ks = ids.flatMap((id) => STREAK_WEEKS.map((w) => keys.streakPaid(w.n, id)));
    const vals = await redis.mget<unknown[]>(...ks);
    const byWeek = new Map<number, StreakReward>();
    for (const v of vals) { const r = parseStreakReward(v); if (r && !byWeek.has(r.week)) byWeek.set(r.week, r); }
    const rewards = [...byWeek.values()].sort((a, b) => b.week - a.week);
    return NextResponse.json({ ok: true, rewards }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: true, rewards: [] });
  }
}
