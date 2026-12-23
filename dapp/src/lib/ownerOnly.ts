import { NextResponse } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { isOwnerAddress } from "@/lib/admins";
import { getRedis } from "@/lib/redis";
import { sessionAddress } from "@/lib/walletSession";

/**
 * Players' money is the owner's alone to see: the admin password AND a wallet
 * session (one signature, kept 30 days) for the owner wallet. Another admin's
 * browser gets a 403 even with the password. Null means go ahead.
 */
export async function ownerOnly(message: string): Promise<NextResponse | null> {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  const who = redis ? await sessionAddress(redis) : null;
  if (!isOwnerAddress(who)) return NextResponse.json({ error: message, code: "owner_only" }, { status: 403 });
  return null;
}
