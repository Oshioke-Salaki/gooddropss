import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { fetchAllDrops } from "@/lib/subgraph";
import { resolveRoots } from "@/lib/roots";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { bannedRoots } from "@/lib/bans";
import { memo } from "@/lib/serverCache";
import { usernamesFor } from "@/lib/compArchive";
import { DROP_STATUS } from "@/types";
import {
  STREAK_WEEKS, STREAK_MIN_DROP_WEI, STREAK_DAYS_NEEDED, STREAK_WEEK_POT_G, STREAK_CAP_G,
  countStreakWeek, streakWeekAt, type StreakClaim, type StreakWeek,
} from "@/lib/huntStreak";

export const runtime = "nodejs";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO = "0x0000000000000000000000000000000000000000";
/** A finished week is counted once it's this far past its end, so late-indexed finds are in. */
const SETTLE_SEC = 120;
const CDN = { "Cache-Control": "public, s-maxage=110, stale-while-revalidate=300" };
// A finished week's count never changes: let the edge hold it longer.
const CDN_FINAL = { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" };

// GET /api/comp/streak[?week=1|2|3][&address=0x…] — public, read-only.
// Who has found drops on how many days in a hunt-streak week, who qualified and
// each qualifier's share. Defaults to the week running now (or the last one).
// With an address, `you` is that player's progress this week. `brief=1` leaves out
// the full player list (the page's card only needs the counts and `you`).
export async function GET(req: NextRequest) {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ ok: false, error: "Storage unavailable" }, { status: 503 });
  const now = Math.floor(Date.now() / 1000);

  const wq = req.nextUrl.searchParams.get("week");
  const week = wq ? STREAK_WEEKS.find((w) => String(w.n) === wq) : streakWeekAt(now);
  if (!week) return NextResponse.json({ ok: false, error: "Unknown week" }, { status: 400 });

  const phase = now < week.startsAt ? "upcoming" : now < week.endsAt ? "live" : "ended";
  const final = now >= week.endsAt + SETTLE_SEC;

  const result = phase === "upcoming"
    ? countStreakWeek([], week)
    : await memo(`streak:${week.n}:${final ? "final" : "open"}`, final ? 10 * 60_000 : 60_000, () => count(redis, week));

  const brief = !!req.nextUrl.searchParams.get("brief");
  const nameOf = brief ? new Map<string, string | null>() : await usernamesFor(redis, result.players.map((p) => p.root));
  const row = (p: (typeof result.players)[number]) => ({ ...p, username: nameOf.get(p.root) ?? null });

  let you = null;
  const address = req.nextUrl.searchParams.get("address");
  if (address && ADDR_RE.test(address)) {
    const root = await resolveIdentityRoot(address.toLowerCase());
    // A re-verified identity is folded into its bound account; only look that up
    // when the identity itself isn't on the list.
    let mine = result.players.find((p) => p.root === root);
    if (!mine && result.players.length) {
      const acct = (await redis.get<string>(keys.refAccount(root)))?.toLowerCase();
      if (acct) mine = result.players.find((p) => p.root === acct);
    }
    you = mine ? row(mine) : { root, days: [], finds: 0, hiders: 0, qualified: false, username: null };
  }

  return NextResponse.json({
    ok: true,
    phase,
    final,
    week: { ...week, potG: STREAK_WEEK_POT_G, capG: STREAK_CAP_G, daysNeeded: STREAK_DAYS_NEEDED, minDropG: Number(STREAK_MIN_DROP_WEI / 10n ** 18n) },
    shareG: result.shareG,
    totalG: result.totalG,
    qualifiedCount: result.qualified.length,
    ...(req.nextUrl.searchParams.get("brief") ? {} : { players: result.players.map(row) }),
    you,
  }, { headers: final ? CDN_FINAL : CDN });
}

// One person, one row: wallets collapse to their GoodDollar identity, and an
// identity that changed after a lapse folds into the account it's bound to, the
// same way the points board counts people.
async function count(redis: NonNullable<ReturnType<typeof getRedis>>, week: StreakWeek) {
  const drops = (await fetchAllDrops()).filter((d) =>
    d.status === DROP_STATUS.Claimed && d.claimer !== ZERO
    && d.claimedAt >= week.startsAt && d.claimedAt < week.endsAt && d.amount >= STREAK_MIN_DROP_WEI);

  const addrs = [...new Set(drops.flatMap((d) => [d.dropper.toLowerCase(), d.claimer.toLowerCase()]))];
  const roots = await resolveRoots(addrs);
  const rawRoots = [...new Set(addrs.map((a) => roots.get(a) ?? a))];
  const acct = rawRoots.length ? await redis.mget<(string | null)[]>(...rawRoots.map((r) => keys.refAccount(r))) : [];
  const aliasOf = new Map<string, string>();
  rawRoots.forEach((r, i) => {
    const a = acct[i]?.toLowerCase();
    if (a && /^0x[0-9a-f]{40}$/.test(a) && a !== r) aliasOf.set(r, a);
  });
  const rootOf = (a: string) => { const r = roots.get(a.toLowerCase()) ?? a.toLowerCase(); return aliasOf.get(r) ?? r; };

  const claims: StreakClaim[] = drops.map((d) => ({
    claimer: rootOf(d.claimer), dropper: rootOf(d.dropper), amountWei: d.amount, at: d.claimedAt,
  }));
  return countStreakWeek(claims, week, await bannedRoots(redis));
}
