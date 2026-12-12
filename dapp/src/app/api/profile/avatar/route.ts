import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { verifyMessage } from "viem";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { isValidAvatarId } from "@/lib/avatars";
import { lockedIn, parseKitId, unlockLabel } from "@/lib/avatarKit";
import { fetchHunterProfile } from "@/lib/subgraph";

const redis = Redis.fromEnv({ retry: { retries: 1, backoff: () => 300 } });
const SIG_WINDOW = 24 * 60 * 60 * 1000; // 24h — cosmetic, anti-replay only

// ── POST /api/profile/avatar ────────────────────────────────────────────────
// Body: { address, avatar, signature, timestamp }
// avatar = a preset id, or "" to reset to the generated avatar. Owner-only: the
// wallet signature proves ownership, and we scope by GoodDollar root so the
// choice follows the person across linked wallets (same as username).
export async function POST(req: NextRequest) {
  let body: { address?: string; avatar?: string; signature?: string; timestamp?: number };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "invalid body" }, { status: 400 }); }

  const { address, signature, timestamp } = body;
  const avatar = (body.avatar ?? "").trim();

  if (!address || !signature || !timestamp) {
    return NextResponse.json({ error: "missing fields" }, { status: 400 });
  }
  // "" clears the choice (back to the address default); anything else must be
  // a current explorer id (`ex-cNN-tN-bN`).
  if (avatar !== "" && !isValidAvatarId(avatar)) {
    return NextResponse.json({ error: "Unknown avatar" }, { status: 400 });
  }
  if (Math.abs(Date.now() - timestamp) > SIG_WINDOW) {
    return NextResponse.json({ error: "That took too long. Please try again." }, { status: 400 });
  }

  const message = `GoodDrops: set avatar "${avatar}" at ${timestamp}`;
  try {
    const valid = await verifyMessage({
      address: address as `0x${string}`,
      message,
      signature: signature as `0x${string}`,
    });
    if (!valid) return NextResponse.json({ error: "Couldn't confirm it's you. Please try again." }, { status: 401 });
  } catch {
    return NextResponse.json({ error: "Couldn't confirm it's you. Please try again." }, { status: 401 });
  }

  // Earned items (G$ medallion, gold gear…) need that many drops found, counted
  // across every wallet the person has linked. Checked after the signature, so
  // only the owner's own count is ever looked up.
  const look = parseKitId(avatar);
  if (look && lockedIn(look, 0).length > 0) {
    const hunter = await fetchHunterProfile(address.toLowerCase(), { fresh: true });
    if (!hunter) return NextResponse.json({ error: "Couldn't check your finds. Try again." }, { status: 503 });
    const missing = lockedIn(look, hunter.dropsClaimed.length);
    if (missing.length) {
      const [, o] = missing[0];
      return NextResponse.json({ error: `${unlockLabel(o)} to wear the ${o.name}.` }, { status: 403 });
    }
  }

  try {
    const root = await resolveIdentityRoot(address.toLowerCase());
    const key  = `gd:profile:${root}`;
    const existing = (await redis.get<Record<string, unknown>>(key)) ?? {};
    const next = { ...existing } as Record<string, unknown>;
    if (avatar) next.avatar = avatar; else delete next.avatar;
    await redis.set(key, next);
    return NextResponse.json({ avatar: avatar || null });
  } catch (e) {
    console.error("[profile/avatar]", e);
    return NextResponse.json({ error: "Storage unavailable — try again" }, { status: 503 });
  }
}
