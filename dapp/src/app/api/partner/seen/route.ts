import { NextRequest, NextResponse } from "next/server";
import { partnerById } from "@/lib/partner";
import { PARTNER_STEPS, PARTNER_VIAS } from "@/lib/partnerStats";
import { recordPartnerStep, recordPartnerWallet } from "@/lib/partnerStore";
import { getRedis } from "@/lib/redis";
import { overLimit } from "@/lib/referralRateLimit";

export const runtime = "nodejs";

const done = (status = 204) => new NextResponse(null, { status });

// POST /api/partner/seen  Body: { partner, step } or { partner, via, address }
// Counts for the admin Partners page only. Unsigned on purpose (asking for a
// signature would get in the way of signing in), so nothing may ever pay out or
// unlock from it.
export async function POST(req: NextRequest) {
  let b: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 300) return done(413);
    b = JSON.parse(text);
    if (!b || typeof b !== "object") return done(400);
  } catch { return done(400); }

  const partner = typeof b.partner === "string" ? partnerById(b.partner)?.id : undefined;
  const step = PARTNER_STEPS.find((s) => s === b.step);
  const via = PARTNER_VIAS.find((v) => v === b.via);
  const address = typeof b.address === "string" && /^0x[0-9a-fA-F]{40}$/.test(b.address) ? b.address.toLowerCase() : null;
  if (!partner || (!step && !(via && address))) return done(400);

  const redis = getRedis();
  if (!redis) return done();
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (await overLimit(redis, "partner", ip, 60, 3600)) return done(429);

  const now = Math.floor(Date.now() / 1000);
  try {
    if (step) await recordPartnerStep(redis, partner, step, now);
    else await recordPartnerWallet(redis, partner, via!, address!, now);
  } catch (e) { console.error("[partner/seen]", e); }
  return done();
}
