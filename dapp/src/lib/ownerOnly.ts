import { NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { canSeeMoney, isOwnerAddress, OWNER_ADDRESS } from "@/lib/admins";
import { resolveIdentityRootStrict } from "@/lib/identityRoot";
import { getRedis } from "@/lib/redis";
import { sessionAddress } from "@/lib/walletSession";

// Money pages need the admin password AND a wallet session (one signature, kept
// 30 days) for an allowed wallet. Another admin's browser gets a 403 even with
// the password.

async function allowOnly(ok: (a: string | null) => boolean, message: string): Promise<{ viewer: string } | NextResponse> {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  const who = redis ? await sessionAddress(redis) : null;
  return who && ok(who) ? { viewer: who } : NextResponse.json({ error: message, code: "owner_only" }, { status: 403 });
}

/** Changing how withdrawals work (pause, connect GoodCash): the owner's alone. Null means go ahead. */
export async function ownerOnly(message: string): Promise<NextResponse | null> {
  const r = await allowOnly(isOwnerAddress, message);
  return r instanceof NextResponse ? r : null;
}

/** Money in & out: the owner, and the second admin without the owner's own money (lib/ownerPrivacy). */
export function moneyViewer(): Promise<{ viewer: string } | NextResponse> {
  return allowOnly(canSeeMoney, "This wallet can't see money in and out.");
}

/** Player check: the owner and the admin who sends players G$. */
export function playerChecker(): Promise<{ viewer: string } | NextResponse> {
  return allowOnly(canSeeMoney, "This wallet can't check players' money.");
}

/**
 * May `viewer` look up `address`? Only the owner may look up the owner, by any
 * wallet linked to them: their balance and totals would give away what they
 * cashed out even with that line removed. Throws when the chain can't say who
 * the wallet belongs to, so a bad connection never lets one through.
 */
export async function canLookUp(viewer: string, address: string): Promise<boolean> {
  if (isOwnerAddress(viewer)) return true;
  const [owner, them] = await Promise.all([resolveIdentityRootStrict(OWNER_ADDRESS), resolveIdentityRootStrict(address)]);
  return !isOwnerAddress(address) && them.toLowerCase() !== owner.toLowerCase();
}
