import { NextRequest, NextResponse } from "next/server";
import { ADDR_RE, store, underLimit } from "@/lib/goodcashServer";
import { listTopUps, topUpEnabled, trackTopUp } from "@/lib/topupServer";
import { TOPUP_ID_RE } from "@/lib/topup";
import { clientIp } from "@/lib/eventAuth";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, code?: string) => NextResponse.json({ error, code }, { status, headers: NO_STORE });

// GET /api/topup?wallet=0x… → this wallet's recent top-ups, newest first.
export async function GET(req: NextRequest) {
  if (!topUpEnabled()) return fail("Adding money isn't available yet.", 404, "not_enabled");
  const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
  if (!ADDR_RE.test(wallet)) return fail("Invalid wallet", 400, "invalid_request");
  const s = store();
  if (!s) return fail("Busy right now. Try again in a moment.", 503);
  try {
    return NextResponse.json({ data: await listTopUps(s, wallet) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[topup/list]", e);
    return fail("Couldn't load your top-ups.", 500);
  }
}

// POST /api/topup { id, wallet } → follow a top-up GoodCash's panel just made.
// Kept only when GoodCash itself says it belongs to this wallet.
export async function POST(req: NextRequest) {
  if (!topUpEnabled()) return fail("Adding money isn't available yet.", 404, "not_enabled");
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return fail("Invalid request", 400); }
  const id = typeof b.id === "string" ? b.id : "";
  const wallet = typeof b.wallet === "string" ? b.wallet : "";
  if (!TOPUP_ID_RE.test(id) || !ADDR_RE.test(wallet)) return fail("Invalid request", 400, "invalid_request");
  const s = store();
  if (!s) return fail("Busy right now. Try again in a moment.", 503);
  if (!(await underLimit(s, "topup-track", clientIp(req.headers), 30, 600))) return fail("Too many tries.", 429, "rate_limited");
  try {
    const rec = await trackTopUp(s, id, wallet);
    if (!rec) return fail("We couldn't find that top-up for this wallet.", 404, "not_found");
    const { wallet: _w, checkedAt: _c, ...view } = rec;
    return NextResponse.json({ topUp: view }, { headers: NO_STORE });
  } catch (e) {
    console.error("[topup/track]", e);
    return fail("Couldn't follow this top-up. It still goes through.", 500);
  }
}
