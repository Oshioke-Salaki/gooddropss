import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { getSpot } from "@/lib/spotStore";
import { publicClient } from "@/lib/publicClient";
import { isVerifiedHuman } from "@/lib/identityRoot";
import { clientIp } from "@/lib/eventAuth";
import { AON_SEEDER } from "@/lib/alwaysOn/address";
import type { Kv } from "@/lib/alwaysOn/store";
import { cashbackDigest, validateCashback } from "@/lib/cashback/config";
import { ownerAct, verifyCashbackSignature, type OwnerAct } from "@/lib/cashback/actions";
import { cashbackView } from "@/lib/cashback/server";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const SPOT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NO_STORE = { "Cache-Control": "private, no-store" };

/** GET /api/cashback?spotId=..&owner=0x..: the shop owner's cashback settings and numbers. */
export async function GET(req: NextRequest) {
  const spotId = req.nextUrl.searchParams.get("spotId") ?? "";
  const owner = (req.nextUrl.searchParams.get("owner") ?? "").toLowerCase();
  if (!SPOT_RE.test(spotId) || !ADDR_RE.test(owner)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const spot = await getSpot(redis, spotId);
    // Not found and not yours look the same.
    if (!spot || spot.ownerAddress.toLowerCase() !== owner) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ view: await cashbackView(redis, spotId), seeder: AON_SEEDER || null }, { headers: NO_STORE });
  } catch (e) {
    console.error("[cashback/get]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load your cashback." }, { status: 500 });
  }
}

/**
 * POST /api/cashback: a signed owner action.
 * Body: { address, signature, timestamp, spotId, action: save|pause|resume|end, settings? }.
 * The wallet signs cashbackMessage(action, spotId, timestamp, digest of settings or "none").
 */
export async function POST(req: NextRequest) {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  if (!AON_SEEDER) return NextResponse.json({ error: "Cashback opens soon." }, { status: 503 });
  const kv = redis as unknown as Kv;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  const who = typeof body.address === "string" ? body.address.toLowerCase() : "";
  const rl = `gd:cb:rl:${who}:${clientIp(req.headers)}`;
  const n = await redis.incr(rl);
  if (n === 1) await redis.expire(rl, 600);
  if (n > 30) return NextResponse.json({ error: "Too many changes. Try again in a few minutes." }, { status: 429 });

  const spotId = typeof body.spotId === "string" && SPOT_RE.test(body.spotId) ? body.spotId : "";
  const action = body.action;
  let a: OwnerAct;
  if (action === "save") a = { action, settings: body.settings };
  else if (action === "pause" || action === "resume" || action === "end") a = { action };
  else return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (!spotId) return NextResponse.json({ error: "Bad request." }, { status: 400 });

  // The signed digest must be of the settings as validated, so what was signed is what's saved.
  let digest = "none";
  if (a.action === "save") {
    const v = validateCashback(a.settings);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    digest = cashbackDigest(v.settings);
  }
  const sigErr = await verifyCashbackSignature(
    kv,
    { address: body.address, signature: body.signature, timestamp: body.timestamp, action: a.action, spotId, digest },
    (x) => publicClient.verifyMessage(x),
  );
  if (sigErr) return NextResponse.json({ error: sigErr }, { status: 401 });

  try {
    const spot = await getSpot(redis, spotId);
    if (!spot) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    // Starting or restarting cashback needs a verified owner, like shop rewards.
    if ((a.action === "save" || a.action === "resume") && !(await isVerifiedHuman(who))) {
      return NextResponse.json({ error: "Verify your face with GoodDollar to offer cashback." }, { status: 403 });
    }
    const r = await ownerAct(kv, a, { owner: who, spot, nowS: Math.floor(Date.now() / 1000) });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true, view: await cashbackView(redis, spotId) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[cashback/post]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't save. Please try again." }, { status: 500 });
  }
}
