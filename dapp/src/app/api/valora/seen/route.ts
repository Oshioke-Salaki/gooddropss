import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { overLimit } from "@/lib/referralRateLimit";
import { VALORA_STEPS, VALORA_VIAS, type ValoraStep, type ValoraVia } from "@/lib/valoraStats";
import { recordValoraStep, recordValoraWallet } from "@/lib/valoraStore";

export const runtime = "nodejs";

const done = (status = 204) => new NextResponse(null, { status });

// POST /api/valora/seen  Body: { step } or { address, via }
// Counts for the admin Valora page only. Unsigned on purpose (asking for a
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

  const step = VALORA_STEPS.find((s) => s === b.step) as ValoraStep | undefined;
  const via = VALORA_VIAS.find((v) => v === b.via) as ValoraVia | undefined;
  const address = typeof b.address === "string" && /^0x[0-9a-fA-F]{40}$/.test(b.address) ? b.address.toLowerCase() : null;
  if (!step && !(via && address)) return done(400);

  const redis = getRedis();
  if (!redis) return done();
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (await overLimit(redis, "valora", ip, 60, 3600)) return done(429);

  const now = Math.floor(Date.now() / 1000);
  try {
    if (step) await recordValoraStep(redis, step, now);
    else await recordValoraWallet(redis, address!, via!, now);
  } catch (e) { console.error("[valora/seen]", e); }
  return done();
}
