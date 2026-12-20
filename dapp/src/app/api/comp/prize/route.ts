import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { FINALS_INDEX } from "@/lib/compArchive";
import { parseCompPrize, type CompPrize } from "@/lib/compPrize";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

// GET /api/comp/prize?address=0x… — public, read-only.
// The points race prizes this person has been paid, newest first, so the app
// can say "your prize is in your wallet" once. Payments are public on chain.
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address") ?? "";
  if (!ADDR_RE.test(address)) return NextResponse.json({ ok: false, error: "Bad address" }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ ok: true, prizes: [] });
  try {
    const root = await resolveIdentityRoot(address.toLowerCase());
    // A re-verified identity is paid under its bound account, as on the board.
    const acct = (await redis.get<string>(keys.refAccount(root)))?.toLowerCase();
    const ids = [...new Set([root, acct].filter(Boolean) as string[])];
    // Every finished race (saved when it ends); prizes are only paid for those.
    const races = await redis.zrange<string[]>(FINALS_INDEX, 0, -1);
    if (!races.length) return NextResponse.json({ ok: true, prizes: [] }, { headers: { "Cache-Control": "private, no-store" } });
    const vals = await redis.mget<unknown[]>(...ids.flatMap((id) => races.map((r) => keys.compPrize(r, id))));
    const byRace = new Map<string, CompPrize>();
    for (const v of vals) { const p = parseCompPrize(v); if (p && !byRace.has(p.race)) byRace.set(p.race, p); }
    const prizes = [...byRace.values()].sort((a, b) => b.paidAt - a.paidAt);
    return NextResponse.json({ ok: true, prizes }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: true, prizes: [] });
  }
}
