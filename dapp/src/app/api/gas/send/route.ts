import { createHash } from "node:crypto";
import { NextRequest, NextResponse, after } from "next/server";
import { gasWallet, isOn, readMode } from "@/lib/gasServer/config";
import { callOff, pay } from "@/lib/gasServer/pay";
import type { GasAnswer } from "@/lib/gas/op";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Our own gas server. An email wallet signs its action; we check it, run it and
// pay the network fee from a wallet that holds nothing else (lib/gasServer).

const MAX_BODY = 52_000; // the longest request we accept, as text
const headers = { "Cache-Control": "private, no-store" };
const say = (a: GasAnswer) => NextResponse.json(a, { headers });

/** Whoever is asking, as a hash: we count requests, we don't keep addresses. */
function caller(req: NextRequest): string {
  let ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (ip.includes(":")) ip = ip.split(":").slice(0, 4).join(":"); // one IPv6 connection owns a whole /64
  return createHash("sha256").update(`gd-gas:${ip}`).digest("hex").slice(0, 20);
}

/** Browsers say which site is asking; ours is the only one that should. */
function fromElsewhere(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).host !== (req.headers.get("host") ?? req.nextUrl.host); } catch { return true; }
}

// GET /api/gas/send?address=0x… → { on }: should this wallet use our gas server?
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return NextResponse.json({ on: false }, { status: 400, headers });
  try { return NextResponse.json({ on: !!gasWallet() && isOn(await readMode(), address) }, { headers }); }
  catch { return NextResponse.json({ on: false }, { headers }); }
}

// POST /api/gas/send { op, auth? }        → run this signed action
// POST /api/gas/send { op, cancel: true } → promise never to run it
export async function POST(req: NextRequest) {
  if (fromElsewhere(req)) return say({ status: "refused", code: "bad_request" });
  let body: Record<string, unknown>;
  try {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) throw 0;
    const text = await req.text();
    if (text.length > MAX_BODY) throw 0;
    body = JSON.parse(text);
    if (!body || typeof body !== "object") throw 0;
  } catch { return say({ status: "refused", code: "bad_request" }); }

  try {
    const r = body.cancel === true ? await callOff(body, caller(req)) : await pay(body, caller(req));
    if (r.later) after(r.later);
    return say(r.answer);
  } catch (e) {
    // Shouldn't happen. We can't say whether anything was sent, so don't: the app asks again.
    console.error("[gas] unexpected", e instanceof Error ? e.message.split("\n")[0] : e);
    return NextResponse.json({ status: "pending" } satisfies GasAnswer, { status: 500, headers });
  }
}
