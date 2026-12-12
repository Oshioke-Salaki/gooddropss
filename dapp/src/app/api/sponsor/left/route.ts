import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { SPONSOR_PER_PERSON, sponsorDay } from "@/lib/sponsorLimits";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

// GET /api/sponsor/left?address=0x…
// How many free (sponsored) transactions this person has left today, counted
// across every wallet they've linked. Read only. The app asks only after a
// sponsored send was refused and the wallet is short on CELO, to tell "you've
// used today's free ones" apart from a plain "needs a top-up".
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address") ?? "";
  if (!ADDR_RE.test(address)) return NextResponse.json({ error: "valid address required" }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ left: null }, { status: 503 });
  try {
    const root = (await resolveIdentityRoot(address.toLowerCase())).toLowerCase();
    const used = Number((await redis.get(keys.sponsorWho(root, sponsorDay()))) ?? 0);
    return NextResponse.json(
      { left: Math.max(0, SPONSOR_PER_PERSON - used), limit: SPONSOR_PER_PERSON },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ left: null }, { status: 503 });
  }
}
