import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { getCompConfig } from "@/lib/competition";
import { getFinalBoard, latestPastBoard } from "@/lib/compArchive";
import { resolveIdentityRoot } from "@/lib/identityRoot";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ID_RE = /^[\w.-]{1,64}$/;
// A saved board never changes, so the edge can hold it for a while. Short enough
// that a race saved a minute ago shows up soon after.
const CDN = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" };

// GET /api/comp/final[?id=…][&address=0x…] — public, read-only.
// The final standings of a finished points race: by id, or by default the most
// recent finished race that isn't the one in the current config. `board` is null
// when there isn't one yet. With an address, `you` is that player's row (or null).
export async function GET(req: NextRequest) {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ ok: false, board: null, you: null }, { status: 503 });

  const id = req.nextUrl.searchParams.get("id");
  const address = req.nextUrl.searchParams.get("address");
  if (id !== null && !ID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const board = id ? await getFinalBoard(redis, id) : await latestPastBoard(redis, (await getCompConfig(redis)).id);
  if (!board) return NextResponse.json({ ok: true, board: null, you: null }, { headers: CDN });

  let you = null;
  if (address && ADDR_RE.test(address)) {
    const root = await resolveIdentityRoot(address.toLowerCase());
    you = board.participants.find((p) => p.root === root || p.aliases.includes(root)) ?? null;
  }
  return NextResponse.json({ ok: true, board, you }, { headers: CDN });
}
