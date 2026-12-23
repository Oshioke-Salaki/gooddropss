import { NextRequest, NextResponse } from "next/server";
import { isBanned } from "@/lib/bans";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { getRedis } from "@/lib/redis";
import { memo } from "@/lib/serverCache";

export const runtime = "nodejs";

// GET /api/paused?address=0x… → { paused }: asked by the app before G$ leaves a wallet.
export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  const address = (req.nextUrl.searchParams.get("address") ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) return NextResponse.json({ paused: false }, { status: 400, headers });
  try {
    const root = await memo(`sp:root:${address}`, 60 * 60_000, () => resolveIdentityRoot(address));
    return NextResponse.json({ paused: await isBanned(getRedis(), root) }, { headers });
  } catch { return NextResponse.json({ paused: false }, { status: 503, headers }); }
}
