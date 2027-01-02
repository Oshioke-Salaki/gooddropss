import { NextResponse } from "next/server";
import type { Redis } from "@upstash/redis";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getBoardSnapshot } from "@/lib/boardSnapshot";
import { PARTNERS } from "@/lib/partner";
import { partnersReport, type PartnersReport } from "@/lib/partnerStats";
import { loadPartnerData } from "@/lib/partnerStore";
import { getRedis } from "@/lib/redis";
import { checkVerified, resolveRoots } from "@/lib/roots";
import { memo } from "@/lib/serverCache";

export const runtime = "nodejs";
export const maxDuration = 30;

// GET /api/admin/partners — who each partner app brings us and what they do. Admin only, read only.
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  try {
    const report = await memo("admin:partners", 60_000, () => build(redis));
    return NextResponse.json({ report }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/partners]", e);
    return NextResponse.json({ error: "Couldn't load partner numbers" }, { status: 500 });
  }
}

// Cheap by design: one storage round trip, the drops and identities the
// leaderboard already built, and chain reads only for partner people.
async function build(redis: Redis): Promise<PartnersReport> {
  const now = Math.floor(Date.now() / 1000), ids = PARTNERS.map((p) => p.id);
  const [{ seen, steps, invites }, snap] = await Promise.all([loadPartnerData(redis, ids, now), getBoardSnapshot()]);
  // Wallets with drops are already resolved; only the rest need looking up.
  const extra = await resolveRoots(seen.map((s) => s.address).filter((a) => !snap.roots.has(a)));
  const roots = extra.size ? new Map([...snap.roots, ...extra]) : snap.roots;

  const friends = new Map<string, number>();
  for (const [a, n] of invites) { const r = roots.get(a) ?? a; friends.set(r, (friends.get(r) ?? 0) + n); }

  const people = [...new Set(seen.map((s) => roots.get(s.address) ?? s.address))];
  const [check, profiles] = await Promise.all([
    checkVerified(people),
    people.length ? redis.mget<({ username?: string } | null)[]>(...people.map((r) => `gd:profile:${r}`)) : [],
  ]);
  // Everyone "ok" but nobody confirmed means the lookup failed, not that nobody is verified.
  const verified = people.length && !check.confirmed.size && check.ok.size ? null : check.confirmed;
  const names = new Map(people.map((r, i) => [r, profiles[i]?.username]));

  const report = partnersReport({ ids, seen, steps, drops: snap.drops, roots, friends, verified, now });
  for (const p of report.partners) for (const x of p.list) x.name = names.get(x.root);
  return report;
}
