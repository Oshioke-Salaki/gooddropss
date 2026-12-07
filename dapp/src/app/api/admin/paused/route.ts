import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import { listPaused, pausePlayer, unpausePlayer } from "@/lib/bans";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { getBoardSnapshot } from "@/lib/boardSnapshot";
import { DROP_STATUS } from "@/types";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const NO_STORE = { "Cache-Control": "private, no-store" };

// GET /api/admin/paused → everyone paused from claiming, with when and why, and
// what they claimed in total (from the shared drop snapshot, at most a minute old).
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  const records = await listPaused(redis);
  const profiles = records.length
    ? await redis.mget<({ username?: string } | null)[]>(...records.map((r) => `gd:profile:${r.root}`))
    : [];

  // Claim totals per paused root, across every linked wallet.
  const totals = new Map<string, { claims: number; wei: bigint; last: number; wallets: Set<string> }>();
  try {
    const snap = await getBoardSnapshot();
    const want = new Set(records.map((r) => r.root));
    for (const d of snap.drops) {
      if (d.status !== DROP_STATUS.Claimed) continue;
      const w = d.claimer.toLowerCase();
      const root = snap.roots.get(w) ?? w;
      if (!want.has(root)) continue;
      const t = totals.get(root) ?? { claims: 0, wei: 0n, last: 0, wallets: new Set<string>() };
      t.claims += 1; t.wei += d.amount; t.last = Math.max(t.last, d.claimedAt || 0); t.wallets.add(w);
      totals.set(root, t);
    }
  } catch { /* totals are context only; the list still shows */ }

  const players = records.map((r, i) => {
    const t = totals.get(r.root);
    return {
      ...r,
      username: profiles[i]?.username ?? null,
      claims: t?.claims ?? 0,
      claimedG: t ? Math.round(Number(t.wei / 10n ** 16n) / 100) : 0,
      lastClaimAt: t?.last || null,
      wallets: t ? t.wallets.size : 0,
    };
  });
  return NextResponse.json({ players }, { headers: NO_STORE });
}

// POST /api/admin/paused { action: "pause", who, reason } | { action: "unpause", root }
// `who` is a username (with or without @) or a wallet address; the pause applies
// to the person's identity root, so every linked wallet is covered.
export async function POST(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  const body = await req.json().catch(() => ({}));

  try {
    if (body.action === "unpause") {
      const root = String(body.root ?? "").toLowerCase();
      if (!ADDR_RE.test(root)) return NextResponse.json({ error: "Unknown player." }, { status: 400 });
      await unpausePlayer(redis, root);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "pause") {
      const who = String(body.who ?? "").trim().replace(/^@/, "");
      const reason = String(body.reason ?? "").trim();
      if (!who) return NextResponse.json({ error: "Enter a username or wallet address." }, { status: 400 });
      if (!reason) return NextResponse.json({ error: "Add a short reason, so the team knows why later." }, { status: 400 });
      let address = who;
      if (!ADDR_RE.test(who)) {
        const found = await redis.get<string>(`gd:username:${who.toLowerCase()}`);
        if (!found) return NextResponse.json({ error: `No player called @${who}.` }, { status: 404 });
        address = String(found);
      }
      const root = (await resolveIdentityRoot(address)).toLowerCase();
      await pausePlayer(redis, root, reason);
      return NextResponse.json({ ok: true, root });
    }
  } catch {
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
