import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { getInviteBonusConfig, inviteBonusG, inviteBonusPhase, inviteBonusSlots, inviteBonusUsed, type InviteBonusConfig } from "@/lib/inviteBonus";
import { inviteBonusOf, loadInviteBonusBoard } from "@/lib/inviteBonusServer";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
// Edge-cached like the other boards; the refresh button cache-busts with `_`.
const CDN = { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" };

// GET /api/comp/invite-bonus[?address=0x…] — the sponsored invite bonus: who
// brought people in during the window, and who got the welcome. Public,
// read-only, server-authoritative.
//   ?summary=1 — just the offer (amount, sponsor, spots left, phase), for the
//                invite sheet. Tiny and cached.
export async function GET(req: NextRequest) {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ ok: false, phase: "upcoming", participants: [], you: null });
  const now = Math.floor(Date.now() / 1000);

  const configOf = (cfg: InviteBonusConfig) => ({
    startsAt: cfg.startsAt, endsAt: cfg.endsAt, potWei: cfg.potWei,
    perInviteWei: cfg.perInviteWei, bonusG: inviteBonusG(cfg), sponsor: cfg.sponsor,
  });

  if (req.nextUrl.searchParams.get("summary")) {
    // Two reads, no board: shown to every invited person on landing.
    const cfg = await getInviteBonusConfig(redis);
    const used = Math.min(await inviteBonusUsed(redis, cfg), inviteBonusSlots(cfg));
    return NextResponse.json({
      ok: true, phase: inviteBonusPhase(cfg, now, used), config: configOf(cfg),
      spotsLeft: Math.max(0, inviteBonusSlots(cfg) - used),
    }, { headers: CDN });
  }

  const board = await loadInviteBonusBoard();
  if (!board) return NextResponse.json({ ok: false, phase: "upcoming", participants: [], you: null });
  const { cfg, entries, stats } = board;
  const phase = inviteBonusPhase(cfg, now, stats.slotsUsed);
  const config = configOf(cfg);

  const roots = [...new Set(entries.flatMap((e) => [e.root, ...e.invitees.map((i) => i.root)]))];
  const nameOf = new Map<string, string | null>();
  if (roots.length) {
    const profiles = await redis.mget<({ username?: string } | null)[]>(...roots.map((r) => `gd:profile:${r}`));
    roots.forEach((r, i) => nameOf.set(r, profiles[i]?.username ?? null));
  }

  const participants = entries.map((e, i) => ({
    root: e.root,
    username: nameOf.get(e.root) ?? null,
    count: e.count,
    welcomed: e.welcomed,
    rank: i + 1,
    invitees: e.invitees.slice(0, 100).map((iv) => ({ root: iv.root, username: nameOf.get(iv.root) ?? null, at: iv.at, bonus: iv.bonus })),
  }));

  type P = (typeof participants)[number];
  let you: (Omit<P, "rank"> & { rank: number | null; bonus: "owed" | "sending" | "paid" | null }) | null = null;
  const address = req.nextUrl.searchParams.get("address");
  if (address && ADDR_RE.test(address)) {
    const root = await resolveIdentityRoot(address.toLowerCase());
    const mine = await inviteBonusOf(root).catch(() => null);
    const row = participants.find((p) => p.root === root);
    you = row
      ? { ...row, bonus: mine?.status ?? null }
      : { root, username: nameOf.get(root) ?? null, count: 0, welcomed: 0, rank: null, invitees: [], bonus: mine?.status ?? null };
  }

  // ?me=1 — just this address's standing, for the cross-link on the points board.
  if (req.nextUrl.searchParams.get("me")) {
    return NextResponse.json({ ok: true, phase, rank: you?.rank ?? null, count: you?.count ?? 0 }, { headers: CDN });
  }

  return NextResponse.json({ ok: true, phase, stats, config, participants, you }, { headers: CDN });
}
