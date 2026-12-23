import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import { dismissPairs, readWarnings } from "@/lib/sharedConnectionStore";

export const runtime = "nodejs";
const NO_STORE = { "Cache-Control": "private, no-store" };
const PAIR = /^0x[0-9a-f]{40}\|0x[0-9a-f]{40}$/;

// GET /api/admin/connections          → accounts claiming far apart on one connection
// GET /api/admin/connections?count=1  → { count } of the ones worth a look, for the menu
export async function GET(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const { warnings, paused } = await readWarnings(redis);
    if (req.nextUrl.searchParams.get("count") === "1") return NextResponse.json({ count: warnings.filter((w) => w.strong).length }, { headers: NO_STORE });
    const roots = [...new Set(warnings.flatMap((w) => w.roots))];
    const profiles = roots.length ? await redis.mget<({ username?: string } | null)[]>(...roots.map((r) => `gd:profile:${r}`)) : [];
    const players = Object.fromEntries(roots.map((r, i) => [r, { username: profiles[i]?.username ?? null, paused: paused.has(r) }]));
    return NextResponse.json({ warnings, players }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Couldn't load it. Refresh to try again." }, { status: 503 });
  }
}

// POST /api/admin/connections { dismiss: pairs } → hide a warning until it happens again
export async function POST(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const { dismiss } = await req.json().catch(() => ({})) ?? {};
  if (!Array.isArray(dismiss) || !dismiss.length || dismiss.length > 200 || dismiss.some((p) => typeof p !== "string" || !PAIR.test(p))) {
    return NextResponse.json({ error: "Nothing to dismiss." }, { status: 400 });
  }
  try { await dismissPairs(redis, dismiss); } catch { return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 }); }
  return NextResponse.json({ ok: true });
}
