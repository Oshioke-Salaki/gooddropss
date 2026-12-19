import { NextRequest, NextResponse } from "next/server";
import { firstSight, forgetEvent, gcConfig, store, syncCashOut, verifySignature, webhookSecret, type GcCashOut } from "@/lib/goodcashServer";
import { syncTopUp } from "@/lib/topupServer";

export const runtime = "nodejs";

// POST /api/goodcash/webhook ← GoodCash. Signed with our webhook secret (env, or stored by "Connect webhook")
// (HMAC over the RAW body, within 5 minutes). Each event is handled once; the
// same event may arrive twice and that's fine. We answer fast (< 5 s).
//
// cashout.paid is what adds a cash out to the central total. Failed, refunded
// and expired ones free the person's daily allowance again. topup.* events keep
// our record of a top-up (naira in) in step; the G$ itself is sent by GoodCash.
export async function POST(req: NextRequest) {
  const secret = await webhookSecret();
  if (!secret || !gcConfig()) return NextResponse.json({ error: "Not configured" }, { status: 503 });

  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("goodcash-signature"), secret)) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }

  let event: { id?: string; type?: string; mode?: string; data?: GcCashOut };
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ error: "Bad body" }, { status: 400 }); }
  if (!event.id || !event.type) return NextResponse.json({ error: "Bad body" }, { status: 400 });

  // A test event can never touch the live total, and the other way round.
  if (event.mode && event.mode !== gcConfig()!.mode) return NextResponse.json({ ok: true, ignored: "mode" });
  const isTopUp = event.type.startsWith("topup.");
  if ((!event.type.startsWith("cashout.") && !isTopUp) || event.type === "cashout.test" || !event.data?.id) {
    return NextResponse.json({ ok: true });
  }

  const s = store();
  if (!s) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 }); // GoodCash retries
  if (!(await firstSight(s, event.id))) return NextResponse.json({ ok: true, duplicate: true });
  try {
    if (isTopUp) await syncTopUp(s, event.data as unknown as Parameters<typeof syncTopUp>[1]);
    else await syncCashOut(s, event.data);
  } catch (e) {
    console.error("[goodcash webhook]", e);
    await forgetEvent(s, event.id).catch(() => {}); // let the retry through
    return NextResponse.json({ error: "Try again" }, { status: 500 }); // retried later
  }
  return NextResponse.json({ ok: true });
}
