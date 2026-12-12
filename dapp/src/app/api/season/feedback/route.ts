import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { sessionAddress } from "@/lib/walletSession";
import { isVerifiedHuman, resolveIdentityRoot, resolveIdentityRootStrict } from "@/lib/identityRoot";
import { getUsername } from "@/lib/serverProfile";
import {
  checkAnswers, formWindow, isFeedbackKind, FEEDBACK_CLOSES, type FeedbackEntry,
} from "@/lib/seasonForms";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

// GET /api/season/feedback → who this browser is, and which forms they've sent.
export async function GET() {
  const redis = getRedis();
  const window = formWindow(FEEDBACK_CLOSES);
  if (!redis) return NextResponse.json({ address: null, window }, { headers: NO_STORE });
  const address = await sessionAddress(redis);
  if (!address) return NextResponse.json({ address: null, window }, { headers: NO_STORE });

  const [verified, root, username] = await Promise.all([
    isVerifiedHuman(address), resolveIdentityRoot(address), getUsername(address),
  ]);
  const [player, stuck] = await Promise.all([
    redis.hexists(keys.seasonFeedback("player"), root),
    redis.hexists(keys.seasonFeedback("stuck"), root),
  ]).catch(() => [0, 0]);
  return NextResponse.json({
    address, verified, username, window,
    sent: { player: !!player, stuck: !!stuck },
  }, { headers: NO_STORE });
}

// POST /api/season/feedback  Body: { kind: "player" | "stuck", answers }
// One answer per person per form. "player" is for verified players (they're the
// ones who can win); "stuck" is for people who signed up but never verified.
export async function POST(req: NextRequest) {
  let body: { kind?: unknown; answers?: unknown };
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 400 }); }

  if (!isFeedbackKind(body.kind)) return NextResponse.json({ error: "Pick a form." }, { status: 400 });
  const kind = body.kind;
  const window = formWindow(FEEDBACK_CLOSES);
  if (window === "soon") return NextResponse.json({ error: "The feedback challenge opens at 10 am on Saturday 12 December." }, { status: 400 });
  if (window === "closed") return NextResponse.json({ error: "The feedback challenge has closed." }, { status: 400 });

  const checked = checkAnswers(kind, body.answers);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 });
  const address = await sessionAddress(redis);
  if (!address) return NextResponse.json({ error: "Confirm it's you first.", code: "no_session" }, { status: 401 });

  // Strict: if the chain can't be read, refuse rather than key this person to
  // the wrong identity (which would let one person send twice from two wallets).
  let root: string;
  try { root = await resolveIdentityRootStrict(address); }
  catch { return NextResponse.json({ error: "Couldn't check your account just now. Try again in a minute." }, { status: 503 }); }
  const [verified, username] = await Promise.all([isVerifiedHuman(address), getUsername(address)]);
  if (kind === "player" && !verified)
    return NextResponse.json({ error: "Verify your account to enter. If verifying is where you got stuck, use the other form." }, { status: 403 });
  if (kind === "player" && !username)
    return NextResponse.json({ error: "Set a username in your profile first, so we can name you if you win." }, { status: 403 });

  const entry: FeedbackEntry = {
    kind, wallet: address, username, verified, answers: checked.answers, ts: Math.floor(Date.now() / 1000),
  };
  try {
    const added = await redis.hsetnx(keys.seasonFeedback(kind), root, JSON.stringify(entry));
    if (!added) return NextResponse.json({ error: "You've already sent this form. Thank you!" }, { status: 409 });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (e) {
    console.error("[season/feedback]", e);
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
  }
}
