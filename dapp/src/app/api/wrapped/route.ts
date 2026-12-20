import { after, NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { REF_ADDR_RE } from "@/lib/referral";
import { clientIp } from "@/lib/eventAuth";
import { overLimit } from "@/lib/referralRateLimit";
import { loadWrapped } from "@/lib/wrapped/load";
import { hasYear } from "@/lib/wrapped/stats";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "private, no-store" };

// GET /api/wrapped?address=0x…  → { stats, words, by } | { empty: true }
// A person's GoodDrops year. Claude writes their words once (lib/wrapped/load
// holds the cost guards); after that every call is served from storage.
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address");
  if (!address || !REF_ADDR_RE.test(address))
    return NextResponse.json({ error: "valid address required" }, { status: 400 });

  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const limited = await overLimit(redis, "wrapped", clientIp(req.headers), 40, 3600);

  try {
    const w = await loadWrapped(redis, address, { allowWrite: !limited, keepAlive: (work) => after(work) });
    if (!w || !hasYear(w.stats)) return NextResponse.json({ empty: true }, { headers: NO_STORE });
    return NextResponse.json(w, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Couldn't load your year right now." }, { status: 503, headers: NO_STORE });
  }
}
