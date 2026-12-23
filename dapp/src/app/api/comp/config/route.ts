import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getCompConfig, setCompConfig, type CompConfig } from "@/lib/competition";
import { archiveIfDue } from "@/lib/compArchive";

export const runtime = "nodejs";
export const maxDuration = 60; // room to score and save the last race before moving on

// GET  /api/comp/config          → current config (public; non-sensitive)
// POST /api/comp/config (admin)  → update pot / dates / tiers / min-drop / bonus.
// Body accepts whole G$ for pot, minDrop & tiers, and ISO strings or unix seconds
// for dates. Every field is optional — only what you send is changed.
export async function GET() {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  return NextResponse.json(await getCompConfig(redis));
}

export async function POST(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  const b = await req.json().catch(() => ({}));
  const patch: Partial<CompConfig> = {};

  if (b.pot !== undefined) {
    const n = Number(b.pot);
    if (!Number.isFinite(n) || n < 0) return bad("pot");
    patch.potWei = (BigInt(Math.round(n)) * 10n ** 18n).toString();
  }
  if (b.startsAt !== undefined) { const t = toUnix(b.startsAt); if (t === null) return bad("startsAt"); patch.startsAt = t; }
  if (b.endsAt !== undefined) { const t = toUnix(b.endsAt); if (t === null) return bad("endsAt"); patch.endsAt = t; }
  if (typeof b.id === "string" && b.id.trim()) patch.id = b.id.trim().slice(0, 64);
  if (b.tiers !== undefined) {
    // Accept an array of numbers or a comma-separated string of whole-G$ prizes.
    const raw = Array.isArray(b.tiers) ? b.tiers : String(b.tiers).split(",");
    const tiers = raw.map((x: unknown) => Number(String(x).trim())).filter((n: number) => Number.isFinite(n) && n >= 0);
    if (tiers.length === 0) return bad("tiers");
    patch.tiers = tiers;
  }
  if (b.minDrop !== undefined) {
    const n = Number(b.minDrop);
    if (!Number.isFinite(n) || n < 0) return bad("minDrop");
    patch.minDropWei = (BigInt(Math.round(n)) * 10n ** 18n).toString();
  }
  if (b.referralBonusWeight !== undefined) {
    const n = Number(b.referralBonusWeight);
    if (!Number.isFinite(n) || n < 0) return bad("referralBonusWeight");
    patch.referralBonusWeight = n;
  }
  if (b.downlineWeights !== undefined) {
    // Array of numbers or comma-separated fractions (e.g. "0.25, 0.1"). Each 0..1.
    const raw = Array.isArray(b.downlineWeights) ? b.downlineWeights : String(b.downlineWeights).split(",");
    const w = raw.map((x: unknown) => Number(String(x).trim())).filter((n: number) => Number.isFinite(n) && n >= 0 && n <= 1);
    if (w.length === 0) return bad("downlineWeights");
    patch.downlineWeights = w.slice(0, 2);
  }

  if (b.legacyDownlineWeights !== undefined) {
    // Network weights for people referred BEFORE the window; same format as above.
    const raw = Array.isArray(b.legacyDownlineWeights) ? b.legacyDownlineWeights : String(b.legacyDownlineWeights).split(",");
    const w = raw.map((x: unknown) => Number(String(x).trim())).filter((n: number) => Number.isFinite(n) && n >= 0 && n <= 1);
    if (w.length === 0) return bad("legacyDownlineWeights");
    patch.legacyDownlineWeights = w.slice(0, 2);
  }
  if (b.bigDrop !== undefined) {
    // Whole G$; 0 turns big-drop points off.
    const n = Number(b.bigDrop);
    if (!Number.isFinite(n) || n < 0) return bad("bigDrop");
    patch.bigDropWei = (BigInt(Math.round(n)) * 10n ** 18n).toString();
  }
  if (b.circleOverlap !== undefined) {
    // Closed-circle rule threshold, 0..0.95; null or "" turns it off.
    if (b.circleOverlap === null || b.circleOverlap === "") patch.circleOverlap = undefined;
    else {
      const n = Number(b.circleOverlap);
      if (!Number.isFinite(n) || n < 0 || n > 0.95) return bad("circleOverlap");
      patch.circleOverlap = n;
    }
  }
  if (b.bigDropPoints !== undefined) {
    const n = Number(b.bigDropPoints);
    if (!Number.isFinite(n) || n < 1 || n > 10) return bad("bigDropPoints");
    patch.bigDropPoints = n;
  }

  if (b.shopDayPoints !== undefined) {
    // Points per day a player pays a shop with G$; 0 turns shop points off.
    const n = Number(b.shopDayPoints);
    if (!Number.isFinite(n) || n < 0 || n > 5) return bad("shopDayPoints");
    patch.shopDayPoints = n;
  }
  if (b.shopMin !== undefined) {
    const n = Number(b.shopMin);
    if (!Number.isFinite(n) || n < 1) return bad("shopMin");
    patch.shopMinWei = (BigInt(Math.round(n)) * 10n ** 18n).toString();
  }
  if (b.shopMaxDays !== undefined) {
    const n = Number(b.shopMaxDays);
    if (!Number.isFinite(n) || n < 0 || n > 60) return bad("shopMaxDays");
    patch.shopMaxDays = Math.floor(n);
  }

  // Check the dates as they will be saved, not only when both arrive together.
  const current = await getCompConfig(redis);
  const startsAt = patch.startsAt ?? current.startsAt, endsAt = patch.endsAt ?? current.endsAt;
  if (endsAt <= startsAt) return bad("endsAt (must be after startsAt)");
  const tiers = patch.tiers ?? current.tiers, potWei = patch.potWei ?? current.potWei;
  // The prizes must add up to the pot exactly: a typo here is real money.
  if (BigInt(tiers.reduce((t, g) => t + Math.round(g), 0)) * 10n ** 18n !== BigInt(potWei)) {
    return NextResponse.json({ error: "Prizes must add up to the pot exactly" }, { status: 400 });
  }

  if (patch.startsAt !== undefined && patch.endsAt !== undefined && patch.endsAt <= patch.startsAt) {
    return bad("endsAt (must be after startsAt)");
  }

  // Moving on to a new race (new id or start): save the finished race's final
  // board first, or its standings disappear from the site with this change.
  const newRace = (patch.id !== undefined && patch.id !== current.id) || (patch.startsAt !== undefined && patch.startsAt !== current.startsAt);
  if (newRace) {
    try {
      await archiveIfDue(redis, current, Math.floor(Date.now() / 1000));
    } catch (e) {
      console.error("comp archive before config change failed", e);
      return NextResponse.json({
        error: "Couldn't save the final standings of the race that just ended, so nothing was changed. Try again in a minute.",
      }, { status: 503 });
    }
  }

  try { return NextResponse.json(await setCompConfig(redis, patch)); }
  catch { return NextResponse.json({ error: "Couldn't save just now. Nothing was changed. Try again." }, { status: 503 }); }
}

function bad(field: string) {
  return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
}
function toUnix(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.floor(v);
  if (typeof v === "string") { const ms = Date.parse(v); if (!Number.isNaN(ms)) return Math.floor(ms / 1000); }
  return null;
}
