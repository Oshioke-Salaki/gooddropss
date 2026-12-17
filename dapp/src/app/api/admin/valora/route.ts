import { NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import { resolveRoots } from "@/lib/roots";
import { fetchAllDrops } from "@/lib/subgraph";
import { valoraReport } from "@/lib/valoraStats";
import { loadValoraSeen, loadValoraSteps } from "@/lib/valoraStore";

export const runtime = "nodejs";

// GET /api/admin/valora — what people who came through Valora do. Admin only, read only.
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const now = Math.floor(Date.now() / 1000);
    const [wallets, others, steps, drops] = await Promise.all([
      loadValoraSeen(redis, "wallet"), loadValoraSeen(redis, "other"), loadValoraSteps(redis, now), fetchAllDrops(),
    ]);
    const roots = await resolveRoots([...wallets, ...others].map((w) => w.address));
    return NextResponse.json(
      { report: valoraReport({ wallets, others, drops, roots, now }), steps },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    console.error("[admin/valora]", e);
    return NextResponse.json({ error: "Couldn't load Valora numbers" }, { status: 500 });
  }
}
