import { NextRequest, NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { sessionAddress } from "@/lib/walletSession";
import { isVerifiedHuman, resolveIdentityRoot, resolveIdentityRootStrict } from "@/lib/identityRoot";
import { getUsername } from "@/lib/serverProfile";
import {
  checkAnswers, feedbackField, formWindow, isFeedbackKind, FEEDBACK_CLOSES, FEEDBACK_PER_PERSON, type FeedbackEntry,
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
  const player = await redis.hexists(keys.seasonFeedback("player"), root).catch(() => 0);
  return NextResponse.json({
    address, verified, username, window,
    sent: { player: !!player },
  }, { headers: NO_STORE });
}

// POST /api/season/feedback  Body: { kind: "player", answers }
// From verified players with a username (they're the ones who can win). A
// person can send more than once, up to FEEDBACK_PER_PERSON; each answer takes
// the next free slot under their identity, so the admin list can count people.
export async function POST(req: NextRequest) {
  let body: { kind?: unknown; answers?: unknown };
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 400 }); }

  if (!isFeedbackKind(body.kind)) return NextResponse.json({ error: "Pick a form." }, { status: 400 });
  const kind = body.kind;
  const window = formWindow(FEEDBACK_CLOSES);
  if (window === "soon") return NextResponse.json({ error: "The feedback challenge opens at 10 am on Saturday 12 December.", code: "window" }, { status: 400 });
  if (window === "closed") return NextResponse.json({ error: "The feedback challenge closed at 6 pm on Monday 21 December. Winners are paid the same day.", code: "window" }, { status: 400 });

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
  if (!verified)
    return NextResponse.json({ error: "Verify your account to enter." }, { status: 403 });
  if (!username)
    return NextResponse.json({ error: "Set a username in your profile first, so we can name you if you win." }, { status: 403 });

  const entry: FeedbackEntry = {
    kind, person: root, wallet: address, username, verified, answers: checked.answers, ts: Math.floor(Date.now() / 1000),
  };
  try {
    // HSETNX per slot: two sends at once can't land in the same slot.
    for (let n = 1; n <= FEEDBACK_PER_PERSON; n++) {
      if (await redis.hsetnx(keys.seasonFeedback(kind), feedbackField(root, n), JSON.stringify(entry))) {
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }
    }
    return NextResponse.json({ error: "We've got plenty of answers from you. Thank you!" }, { status: 409 });
  } catch (e) {
    console.error("[season/feedback]", e);
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
  }
}
