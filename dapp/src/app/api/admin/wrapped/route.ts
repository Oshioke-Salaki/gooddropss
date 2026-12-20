import { NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import { loadReport } from "@/lib/wrapped/track";

export const runtime = "nodejs";

// GET /api/admin/wrapped — opens, finishes, shares and ratings. Admin only, read only.
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    return NextResponse.json({ report: await loadReport(redis) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/wrapped]", e);
    return NextResponse.json({ error: "Couldn't load Wrapped numbers" }, { status: 500 });
  }
}
