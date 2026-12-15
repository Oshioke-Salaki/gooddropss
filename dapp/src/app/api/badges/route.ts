import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { fetchHunterProfile } from "@/lib/subgraph";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import {
  evaluateBadges, ruleProgress, tierOf, categoryOf, type BadgeInputs,
} from "@/lib/badges";
import { loadDefs, loadSets } from "@/lib/badgeDefs";
import { loadBadgeFacts } from "@/lib/badgeFacts";
import { awardBadges, limitedState } from "@/lib/badgeAward";
import type { Kv } from "@/lib/alwaysOn/store";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

// GET /api/badges?address=0x…
//
// Lazy evaluate-and-award: recompute eligibility from the subgraph (identity-
// scoped, so ALL of a person's linked wallets count) and award anything new.
// Earned badges are append-only — re-evaluation never revokes. Returns the full
// wall (earned + locked), set progress, holder counts, and what was newly
// earned on THIS call so the client can celebrate.
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address");
  // `fresh=1` bypasses the CDN cache — used by the post-claim celebration and a
  // hunter viewing their OWN wall, which must reflect a just-earned badge at once.
  // Everyone else (viewing others' profiles, crawlers) gets a 60s CDN cache, so
  // repeat views don't re-invoke this function — a direct cut to Active CPU.
  const fresh = req.nextUrl.searchParams.get("fresh") === "1";
  const cacheHeader = fresh
    ? "no-store"
    : "public, s-maxage=60, stale-while-revalidate=300";
  if (!address || !ADDR_RE.test(address))
    return NextResponse.json({ error: "Invalid address" }, { status: 400 });

  const redis = getRedis();
  if (!redis) return NextResponse.json({ badges: [], sets: [], newlyEarned: [] });

  try {
    const [root, profile, defs, sets] = await Promise.all([
      resolveIdentityRoot(address),
      fetchHunterProfile(address, { fresh }),
      loadDefs(redis),
      loadSets(redis),
    ]);

    const now = Math.floor(Date.now() / 1000);

    // Streak — best-effort; badge evaluation must not fail if it's missing.
    let bestStreak = 0;
    try {
      const raw = await redis.get<string | { best?: number }>(keys.streak(root));
      const s = typeof raw === "string" ? JSON.parse(raw) : raw;
      bestStreak = Number(s?.best ?? 0) || 0;
    } catch { /* stays 0 */ }

    // Subgraph down → show what's stored, award nothing (never guess).
    let inputs: BadgeInputs | null = null;
    if (profile) {
      const facts = await loadBadgeFacts(redis, { address, root, claimed: profile.dropsClaimed, created: profile.dropsCreated, now });
      inputs = { claimed: profile.dropsClaimed, created: profile.dropsCreated, bestStreak, ...facts };
    }

    // Already earned (zset id → earnedAt seconds), minted, and Limited badges' copies.
    const kv = redis as unknown as Kv;
    const limitedIds = defs.filter((d) => d.cap).map((d) => d.id);
    const [earnedRaw, mintedArr, limited] = await Promise.all([
      redis.zrange<(string | number)[]>(keys.badgesOf(root), 0, -1, { withScores: true }),
      redis.smembers(keys.badgeMinted(root)),
      limitedState(kv, root, limitedIds),
    ]);
    const earnedAt = new Map<string, number>();
    for (let i = 0; i < (earnedRaw ?? []).length; i += 2) earnedAt.set(String(earnedRaw![i]), Number(earnedRaw![i + 1]));
    const minted = new Set((mintedArr ?? []).map(String));

    // Award anything newly eligible (append-only). Sold-out Limited badges aren't tried.
    const eligible = inputs ? new Set(evaluateBadges(defs, inputs)) : new Set<string>();
    const toAward = defs.filter((d) => eligible.has(d.id) && !earnedAt.has(d.id) && (!d.cap || (limited.issued.get(d.id) ?? 0) < d.cap));
    const awarded = toAward.length ? await awardBadges(kv, root, toAward, now) : { ids: [], serials: new Map<string, number>() };
    for (const id of awarded.ids) earnedAt.set(id, now);
    for (const [id, n] of awarded.serials) { limited.serial.set(id, n); limited.issued.set(id, Math.max(limited.issued.get(id) ?? 0, n)); }
    const newlyEarned = awarded.ids;

    // Rarity: holder counts for every badge, plus everyone who has found a drop
    // (the share's denominator), in one round trip.
    const hp = redis.pipeline();
    for (const d of defs) hp.scard(keys.badgeHolders(d.id));
    hp.scard(keys.badgeHolders("first-hunt"));
    const counts = ((await hp.exec()) as unknown[]).map((n) => Number(n) || 0);
    const hunters = counts[defs.length] ?? 0;

    const badges = defs.map((d, i) => {
      const earned = earnedAt.has(d.id);
      const left = d.cap ? Math.max(0, d.cap - (limited.issued.get(d.id) ?? 0)) : null;
      return {
        id: d.id,
        name: d.name,
        emoji: d.emoji,
        description: d.description,
        builtin: !!d.builtin,
        tier: tierOf(d),
        category: categoryOf(d),
        earned,
        earnedAt: earnedAt.get(d.id) ?? null,
        holders: counts[i] ?? 0,
        share: hunters > 0 ? Math.min(1, (counts[i] ?? 0) / hunters) : null,
        minted: minted.has(d.id),
        // Limited badges: how many copies exist, how many are left, and this person's number.
        cap: d.cap ?? null,
        left,
        serial: limited.serial.get(d.id) ?? null,
        // How far along an unearned badge is ("37 of 50"), for "your next badge". None once sold out.
        progress: !earned && inputs && left !== 0 ? ruleProgress(d.rule, inputs) : null,
      };
    });

    const res = NextResponse.json({ badges, sets, newlyEarned, hunters });
    res.headers.set("Cache-Control", cacheHeader);
    return res;
  } catch (e) {
    console.error("[badges/get]", e);
    return NextResponse.json({ badges: [], sets: [], newlyEarned: [] });
  }
}
