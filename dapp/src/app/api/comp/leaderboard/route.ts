import { NextRequest, NextResponse, after } from "next/server";
import { getRedis } from "@/lib/redis";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { getCompConfig, compPhase, tierPrizeG } from "@/lib/competition";
import { computeScores } from "@/lib/competitionV2";
import { memo } from "@/lib/serverCache";
import { archiveDue, archiveIfDue, rootsOf, usernamesFor } from "@/lib/compArchive";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
// Served from Vercel's CDN (keyed by the full URL, incl. ?address) so the every-60s
// polls mostly hit the edge instead of a function. The refresh button cache-busts.
const CDN = { "Cache-Control": "public, s-maxage=110, stale-while-revalidate=300" };

interface ClaimerRef { root: string; username: string | null; referred: boolean; gG: number; big: boolean }

// GET /api/comp/leaderboard[?address=0x…] — public, read-only, server-authoritative.
// Rank by REACH: distinct verified people who claimed a drop you created (someone
// you also referred counts extra). The top N split the pot at the end.
export async function GET(req: NextRequest) {
  const redis = getRedis();
  const now = Math.floor(Date.now() / 1000);
  const address = req.nextUrl.searchParams.get("address");

  if (!redis) return NextResponse.json({ ok: false, phase: "upcoming", participants: [], you: null });

  const cfg = await getCompConfig(redis);
  const phase = compPhase(cfg, now);
  // Scoring reads the whole drop set, resolves identities and checks
  // verification — seconds of work that every poll (and every ?address variant,
  // which the CDN caches separately) used to redo. Compute once per minute per
  // instance and share it; once the window has closed the result is final, so
  // hold it longer. The config is part of the key, so an admin edit takes effect
  // on the next request.
  // Final only a couple of minutes after the close, so late-indexed drops from
  // the last minute are in. Its own cache slot: a board computed while the race
  // was still running must never be served (or saved) as the final one.
  const settled = archiveDue(cfg, now);
  const { entries, stats } = await memo(
    // Every scoring setting is in the key (not just the dates), so any admin edit
    // to weights or thresholds shows on the very next request.
    `comp:scores:${settled ? "final" : "open"}:${JSON.stringify(cfg)}`,
    settled ? 10 * 60_000 : 60_000,
    () => computeScores(cfg),
  );

  const nameOf = await usernamesFor(redis, rootsOf({ entries, stats }));
  // Once the race has closed, keep its final board so it can still be shown
  // after the config moves on to the next race. Once per race, after the reply.
  if (settled) {
    after(() => archiveIfDue(redis, cfg, now, { board: { entries, stats }, nameOf })
      .catch((e) => console.error("comp archive failed", e)));
  }
  // A row that folds in a person's newer identity shows the name they use now.
  const displayName = (a: { root: string; aliases?: string[] }) =>
    (a.aliases ?? []).map((r) => nameOf.get(r)).find((n) => !!n) ?? nameOf.get(a.root) ?? null;

  const participants = entries.map((a, i) => ({
    root: a.root,
    aliases: a.aliases ?? [],
    username: displayName(a),
    reach: a.reach,
    reachPts: a.reachPts,
    bigReach: a.bigReach,
    claims: a.claims,
    claimPts: a.claimPts,
    refs: a.refs,
    shopDays: a.shopDays ?? 0,
    shopPts: a.shopPts ?? 0,
    depth: a.depth,
    depthFresh: a.depthFresh,
    downline: a.downline,
    base: a.base,
    score: a.score,
    circleCut: a.circleCut,
    dropsClaimed: a.dropsClaimed,
    gDropped: a.gDropped,
    rank: i + 1,
    prizeG: tierPrizeG(cfg, i + 1),
    claimers: a.claimers.slice(0, 100).map((c) => ({
      root: c.root, username: nameOf.get(c.root) ?? null, referred: c.referred, gG: c.gG, big: c.big,
    }) as ClaimerRef),
  }));

  type P = (typeof participants)[number];
  let you: P | { root: string; aliases: string[]; username: string | null; reach: number; reachPts: number; bigReach: number; claims: number; claimPts: number; refs: number; shopDays: number; shopPts: number; depth: number; depthFresh: number; downline: number; base: number; score: number; circleCut: number; dropsClaimed: number; gDropped: number; rank: null; prizeG: number; claimers: ClaimerRef[] } | null = null;
  if (address && ADDR_RE.test(address)) {
    const root = await resolveIdentityRoot(address.toLowerCase());
    const idx = participants.findIndex((p) => p.root === root || p.aliases.includes(root));
    you = idx >= 0 ? participants[idx]
      : { root, aliases: [] as string[], username: nameOf.get(root) ?? null, reach: 0, reachPts: 0, bigReach: 0, claims: 0, claimPts: 0, refs: 0, shopDays: 0, shopPts: 0, depth: 0, depthFresh: 0, downline: 0, base: 0, score: 0, circleCut: 0, dropsClaimed: 0, gDropped: 0, rank: null, prizeG: 0, claimers: [] };
  }

  // ?me=1 — just this address's standing, for the cross-link on the other board.
  // Same computation, but a tiny payload instead of the full leaderboard.
  if (req.nextUrl.searchParams.get("me")) {
    return NextResponse.json({ ok: true, phase, rank: you && "rank" in you ? you.rank : null, score: you?.score ?? 0 }, { headers: CDN });
  }

  return NextResponse.json({
    ok: true, mode: "tiered", phase, stats,
    config: {
      id: cfg.id, startsAt: cfg.startsAt, endsAt: cfg.endsAt, potWei: cfg.potWei, tiers: cfg.tiers,
      minDropWei: cfg.minDropWei ?? null, downlineWeights: cfg.downlineWeights ?? null,
      legacyDownlineWeights: cfg.legacyDownlineWeights ?? null,
      bigDropWei: cfg.bigDropWei ?? null, bigDropPoints: cfg.bigDropPoints ?? null,
      referralBonusWeight: cfg.referralBonusWeight ?? null,
      circleOverlap: cfg.circleOverlap ?? null,
      shopDayPoints: cfg.shopDayPoints ?? null, shopMinWei: cfg.shopMinWei ?? null, shopMaxDays: cfg.shopMaxDays ?? null,
    },
    participants, you,
  }, { headers: CDN });
}
