import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getRedis } from "@/lib/redis";
import { isOwnerAddress } from "@/lib/admins";
import { sessionAddress } from "@/lib/walletSession";
import { cashOutHealth, cashOutPaused, connectWebhook, gcConfig, setCashOutPaused, store, totals } from "@/lib/goodcashServer";
import { topUpEnabled, topUpTotals } from "@/lib/topupServer";
import { keyMode, topUpKey } from "@/lib/topup";

export const runtime = "nodejs";

const WEBHOOK_URL = "https://www.gooddrops.xyz/api/goodcash/webhook";

// GET /api/admin/cashouts[?all=1] → the central cash-out figure (everything our users have
// cashed out, in G$ and in naira at the time of each cash out), money added with naira
// (GoodCash top-ups), plus a health check.
export async function GET(req: NextRequest) {
  const denied = await ownerOnly();
  if (denied) return denied;
  const cfg = gcConfig();
  const s = store();
  if (!cfg || !s) return NextResponse.json({ configured: false });
  const all = new URL(req.url).searchParams.get("all") === "1";
  const [t, health, paused, tu] = await Promise.all([totals(s, all ? 5000 : 50), cashOutHealth(), cashOutPaused(), topUpTotals(s, all ? 2000 : 50).catch((e) => {
    // Top-up figures are extra: if they can't load, the withdrawal figures still must.
    console.error("[admin cashouts] top-ups", e);
    return { count: 0, naira: 0, people: 0, recent: [] };
  })]);
  const [recent, topUpRecent] = await Promise.all([withUsernames(t.recent), withUsernames(tu.recent.map((r) => ({ ...r, root: r.wallet })))]);
  // Add money (naira in): on only with our publishable key in the same mode as the secret key.
  const pk = topUpKey();
  const topUps = {
    ...tu, recent: topUpRecent,
    enabled: topUpEnabled(),
    why: topUpEnabled() ? null : !pk ? "missing_key" : keyMode(pk) !== cfg.mode ? "mode_mismatch" : "off",
  };
  return NextResponse.json({ configured: true, mode: cfg.mode, paused, ...t, recent, health, topUps }, { headers: { "Cache-Control": "private, no-store" } });
}

// POST /api/admin/cashouts { action: "connect-webhook" } → register our webhook
// with GoodCash using the server's own key; the signing secret never leaves the server.
export async function POST(req: NextRequest) {
  const denied = await ownerOnly();
  if (denied) return denied;
  const body = await req.json().catch(() => ({}));
  // Pause or resume withdrawals (GoodCash maintenance). Ones already under way finish either way.
  if (body.action === "pause" || body.action === "resume") {
    try { await setCashOutPaused(body.action === "pause"); }
    catch { return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 }); }
    return NextResponse.json({ ok: true, paused: body.action === "pause" });
  }
  if (body.action !== "connect-webhook") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  const r = await connectWebhook(WEBHOOK_URL);
  return NextResponse.json(r, { status: r.ok ? 200 : 502 });
}

/** Add each player's GoodDrops username and avatar (by identity root, then by wallet). Best-effort. */
async function withUsernames<R extends { wallet: string; root: string }>(rows: R[]): Promise<(R & { username: string | null; avatar?: string | null })[]> {
  const redis = getRedis();
  if (!redis || !rows.length) return rows.map((r) => ({ ...r, username: null }));
  try {
    const ids = [...new Set(rows.flatMap((r) => [r.root, r.wallet].filter(Boolean).map((a) => a.toLowerCase())))];
    const profiles = await redis.mget<({ username?: string; avatar?: string } | null)[]>(...ids.map((a) => `gd:profile:${a}`));
    const profileOf = new Map(ids.map((a, i) => [a, profiles[i]?.username ? profiles[i] : null]));
    return rows.map((r) => {
      const p = profileOf.get(r.root?.toLowerCase()) ?? profileOf.get(r.wallet.toLowerCase()) ?? null;
      return { ...r, username: p?.username ?? null, avatar: p?.avatar ?? null };
    });
  } catch {
    return rows.map((r) => ({ ...r, username: null }));
  }
}

/**
 * Withdrawals are the owner's alone: the admin password AND a wallet session
 * (one signature, kept 30 days) for the owner wallet. Another admin's browser
 * gets a 403 even with the password.
 */
async function ownerOnly(): Promise<NextResponse | null> {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  const who = redis ? await sessionAddress(redis) : null;
  if (!isOwnerAddress(who)) return NextResponse.json({ error: "Only the owner wallet can see withdrawals.", code: "owner_only" }, { status: 403 });
  return null;
}
