import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { aonKeys, listCampaigns, type Kv } from "@/lib/alwaysOn/store";
import { actionDigest, sponsorAct, type SponsorAction } from "@/lib/alwaysOn/actions";
import { verifyAonSignature } from "@/lib/alwaysOn/auth";
import { dropBounds, viewsFor } from "@/lib/alwaysOn/server";
import { AON_SEEDER } from "@/lib/alwaysOn/address";
import { clientIp } from "@/lib/eventAuth";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ID_RE = /^aon[0-9a-z]{4,20}$/;

/** GET /api/aon?owner=0x..[&id=..]: a sponsor's always-on campaigns (with activity when one id is asked for). */
export async function GET(req: NextRequest) {
  const owner = req.nextUrl.searchParams.get("owner") ?? "";
  const id = req.nextUrl.searchParams.get("id");
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const kv = redis as unknown as Kv;
  const bounds = await dropBounds();
  if (!ADDR_RE.test(owner)) return NextResponse.json({ campaigns: [], seeder: AON_SEEDER || null, bounds });
  try {
    const ids = await kv.smembers<string[]>(aonKeys.byOwner(owner.toLowerCase()));
    const want = id ? ids.filter((x) => x === id) : ids;
    const list = (await listCampaigns(kv, want)).reverse(); // newest first
    const views = await viewsFor(kv, list, { log: !!id });
    return NextResponse.json({ campaigns: views, seeder: AON_SEEDER || null, bounds }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[aon/get]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't load your campaigns." }, { status: 500 });
  }
}

/**
 * POST /api/aon: a signed sponsor action.
 * Body: { address, signature, timestamp, action, id?, settings? }. The wallet signs
 * aonMessage(action, id or "new", timestamp, digest of the settings or "none").
 */
export async function POST(req: NextRequest) {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const kv = redis as unknown as Kv;
  if (!AON_SEEDER) return NextResponse.json({ error: "Always-on campaigns open soon." }, { status: 503 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad request." }, { status: 400 }); }

  // A light per-address-and-IP brake on writes.
  const who = typeof body.address === "string" ? body.address.toLowerCase() : "";
  const n = await redis.incr(`gd:aon:rl:${who}:${clientIp(req.headers)}`);
  if (n === 1) await redis.expire(`gd:aon:rl:${who}:${clientIp(req.headers)}`, 600);
  if (n > 30) return NextResponse.json({ error: "Too many changes. Try again in a few minutes." }, { status: 429 });

  const action = body.action;
  let a: SponsorAction;
  if (action === "create") a = { action, settings: body.settings };
  else if (action === "update" && typeof body.id === "string" && ID_RE.test(body.id)) a = { action, id: body.id, settings: body.settings };
  else if ((action === "pause" || action === "resume" || action === "withdraw" || action === "share" || action === "unshare")
    && typeof body.id === "string" && ID_RE.test(body.id)) a = { action, id: body.id };
  else return NextResponse.json({ error: "Unknown action." }, { status: 400 });

  const bounds = await dropBounds();
  const digest = actionDigest(a, bounds);
  if (typeof digest !== "string") return NextResponse.json({ error: digest.error }, { status: 400 });

  const sigErr = await verifyAonSignature(kv, {
    address: body.address, signature: body.signature, timestamp: body.timestamp,
    action: a.action, campaignId: a.action === "create" ? "new" : a.id, digest,
  });
  if (sigErr) return NextResponse.json({ error: sigErr }, { status: 401 });

  try {
    const r = await sponsorAct(kv, who, a, Math.floor(Date.now() / 1000), { bounds });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const [view] = await viewsFor(kv, [r.campaign]);
    return NextResponse.json({ campaign: view, review: r.review });
  } catch (e) {
    console.error("[aon/post]", (e as Error).message);
    return NextResponse.json({ error: "Couldn't save that. Please try again." }, { status: 500 });
  }
}
