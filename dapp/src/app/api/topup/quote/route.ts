import { NextRequest, NextResponse } from "next/server";
import { store, underLimit } from "@/lib/goodcashServer";
import { quoteTopUp, topUpEnabled } from "@/lib/topupServer";
import { clientIp } from "@/lib/eventAuth";

export const runtime = "nodejs";

// GET /api/topup/quote?amountNaira=5000 → about how much G$ arrives, the least
// it will be, and every fee line. Shown as GoodCash gives it. G$ only: GoodCash
// can also deliver CELO, which we don't offer (players never need to hear of it).
export async function GET(req: NextRequest) {
  if (!topUpEnabled()) return NextResponse.json({ error: "Adding money isn't available yet.", code: "not_enabled" }, { status: 404 });
  const sp = req.nextUrl.searchParams;
  const amountNaira = Number(sp.get("amountNaira") ?? "");
  const s = store();
  if (s && !(await underLimit(s, "topup-quote", clientIp(req.headers), 120, 600))) {
    return NextResponse.json({ error: "Too many tries. Wait a moment and try again.", code: "rate_limited" }, { status: 429 });
  }
  const r = await quoteTopUp(amountNaira, "g");
  if (!r.ok) return NextResponse.json({ error: r.error.message, code: r.error.code }, { status: r.error.status });
  return NextResponse.json(r.data, { headers: { "Cache-Control": "no-store" } });
}
