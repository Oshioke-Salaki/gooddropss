import { NextRequest, NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { isAdminAuthed } from "@/lib/adminAuth";
import { getInviteBonusConfig, inviteBonusUsed, setInviteBonusConfig, type InviteBonusConfig } from "@/lib/inviteBonus";

export const runtime = "nodejs";

// GET  /api/comp/invite-bonus/config          → current invite-bonus config (public)
// POST /api/comp/invite-bonus/config (admin)  → update pot / per person / sponsor /
// dates / id. Whole G$ for amounts; ISO strings or unix seconds for dates. Every
// field is optional: only what you send is changed.
export async function GET() {
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
  return NextResponse.json(await getInviteBonusConfig(redis));
}

export async function POST(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  const b = await req.json().catch(() => ({}));
  const patch: Partial<InviteBonusConfig> = {};
  const G = 10n ** 18n;

  if (b.pot !== undefined) {
    const n = Number(b.pot);
    if (!Number.isFinite(n) || n < 0) return bad("pot");
    patch.potWei = (BigInt(Math.round(n)) * G).toString();
  }
  if (b.perInvite !== undefined) {
    const n = Number(b.perInvite);
    if (!Number.isFinite(n) || n <= 0) return bad("perInvite");
    patch.perInviteWei = (BigInt(Math.round(n)) * G).toString();
  }
  if (b.sponsor !== undefined) {
    if (typeof b.sponsor !== "string" || !b.sponsor.trim()) return bad("sponsor");
    patch.sponsor = b.sponsor.trim().slice(0, 40);
  }
  if (b.startsAt !== undefined) { const t = toUnix(b.startsAt); if (t === null) return bad("startsAt"); patch.startsAt = t; }
  if (b.endsAt !== undefined) { const t = toUnix(b.endsAt); if (t === null) return bad("endsAt"); patch.endsAt = t; }
  // A new id starts a fresh run: new pot counter, new records, new board.
  if (typeof b.id === "string" && b.id.trim()) patch.id = b.id.trim().slice(0, 64);

  const current = await getInviteBonusConfig(redis);
  const next = { ...current, ...patch };
  if (next.endsAt <= next.startsAt) return bad("endsAt (must be after startsAt)");
  // Mid-run, the pot can't shrink below what's already been promised to people.
  if (next.id === current.id) {
    const used = await inviteBonusUsed(redis, current);
    if (patch.perInviteWei && patch.perInviteWei !== current.perInviteWei && used > 0) {
      return NextResponse.json({ error: "Can't change the amount per person once welcomes have been given. Start a new run (new id) instead." }, { status: 409 });
    }
    if (BigInt(next.potWei) < BigInt(used) * BigInt(next.perInviteWei)) {
      return NextResponse.json({ error: `The pot can't go below the ${used} welcomes already given.` }, { status: 409 });
    }
  }

  return NextResponse.json(await setInviteBonusConfig(redis, patch));
}

function bad(field: string) {
  return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
}
function toUnix(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.floor(v);
  if (typeof v === "string") { const ms = Date.parse(v); if (!Number.isNaN(ms)) return Math.floor(ms / 1000); }
  return null;
}
