import { NextRequest, NextResponse } from "next/server";
import { ADDR_RE, cashOutEnabled, cashOutPaused } from "@/lib/goodcashServer";
import { returnedFor } from "@/lib/resendServer";

export const runtime = "nodejs";
export const maxDuration = 30;

// GET /api/cashout/returned?wallet=0x… → withdrawals the bank couldn't take, that
// can be sent again or are on their way. Asked once per visit; nearly always one
// small storage read and an empty list.
export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
  if (!ADDR_RE.test(wallet)) return NextResponse.json({ error: "Invalid wallet" }, { status: 400, headers });
  if (!cashOutEnabled()) return NextResponse.json({ data: [] }, { headers });
  try {
    const data = await returnedFor(wallet);
    if (data.length && (await cashOutPaused())) return NextResponse.json({ data: data.filter((v) => v.state === "moving") }, { headers });
    return NextResponse.json({ data }, { headers });
  } catch (e) {
    console.warn("[resend] list failed", e);
    return NextResponse.json({ error: "Try again" }, { status: 503, headers });
  }
}
