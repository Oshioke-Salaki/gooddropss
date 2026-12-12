import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getRedis, keys } from "@/lib/redis";
import { sessionAddress } from "@/lib/walletSession";
import { isVerifiedHuman, resolveIdentityRoot, resolveIdentityRootStrict } from "@/lib/identityRoot";
import { getUsername } from "@/lib/serverProfile";
import {
  cleanHandle, formWindow, isContentCategory, normalizePostUrl, postId, parseContentEntries,
  CONTENT_CLOSES, ENTRIES_PER_CATEGORY, type ContentEntry,
} from "@/lib/seasonForms";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

// GET /api/season/content → who this browser is, and the entries they've sent.
export async function GET() {
  const redis = getRedis();
  const window = formWindow(CONTENT_CLOSES);
  if (!redis) return NextResponse.json({ address: null, window }, { headers: NO_STORE });
  const address = await sessionAddress(redis);
  if (!address) return NextResponse.json({ address: null, window }, { headers: NO_STORE });

  const [verified, root, username] = await Promise.all([
    isVerifiedHuman(address), resolveIdentityRoot(address), getUsername(address),
  ]);
  const raw = await redis.lrange(keys.seasonContentMine(root), 0, -1).catch(() => []);
  return NextResponse.json({ address, verified, username, window, entries: parseContentEntries(raw) }, { headers: NO_STORE });
}

// POST /api/season/content  Body: { category, url, handle, tagged, follows }. X posts only.
// Verified players only, up to 3 entries per category, and each post only once.
//
// Every step is a single atomic Redis command, so two taps at once can't slip
// past the limit or enter the same post twice:
//   1. SADD the post link       → already there means someone entered it
//   2. HINCRBY the category tally → over the limit means undo 1 and 2
//   3. RPUSH the entry           → a failure here undoes 1 and 2
export async function POST(req: NextRequest) {
  let body: { category?: unknown; url?: unknown; handle?: unknown; tagged?: unknown; follows?: unknown };
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 400 }); }

  const window = formWindow(CONTENT_CLOSES);
  if (window === "soon") return NextResponse.json({ error: "Entries open at 10 am on Saturday 12 December.", code: "window" }, { status: 400 });
  if (window === "closed") return NextResponse.json({ error: "Entries closed on 30 December. Winners are announced on Saturday 2 January.", code: "window" }, { status: 400 });

  if (!isContentCategory(body.category)) return NextResponse.json({ error: "Pick a category." }, { status: 400 });
  const category = body.category;
  const url = normalizePostUrl(body.url);
  if (!url) return NextResponse.json({ error: "Paste the link to your post on X. The competition is on X only." }, { status: 400 });
  const handle = cleanHandle(body.handle);
  if (!handle) return NextResponse.json({ error: "Enter your X username, like @gooddropss." }, { status: 400 });

  // Posts that don't tag all four accounts, or entrants who don't follow both,
  // aren't considered. We check by hand before judging; this makes them say so.
  if (body.tagged !== true) return NextResponse.json({ error: "Your post must tag @gooddropss, @usegoodcash, @gooddollarorg and @Celo." }, { status: 400 });
  if (body.follows !== true) return NextResponse.json({ error: "Follow @gooddropss and @usegoodcash on X to enter." }, { status: 400 });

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
  if (!verified) return NextResponse.json({ error: "Verify your account to enter." }, { status: 403 });
  if (!username) return NextResponse.json({ error: "Set a username in your profile first, so we can name you if you win." }, { status: 403 });

  const tally = `${root}:${category}`;
  let claimedUrl = false;
  let counted = false;
  try {
    claimedUrl = (await redis.sadd(keys.seasonContentUrls(), postId(url)!)) === 1;
    if (!claimedUrl) return NextResponse.json({ error: "This post has already been entered. Only the person who made a post can enter it.", code: "duplicate" }, { status: 409 });

    const n = await redis.hincrby(keys.seasonContentCounts(), tally, 1);
    counted = true;
    if (n > ENTRIES_PER_CATEGORY) {
      await undo();
      return NextResponse.json({ error: `You've sent ${ENTRIES_PER_CATEGORY} entries in this category already.` }, { status: 400 });
    }

    const entry: ContentEntry = {
      id: randomBytes(6).toString("hex"),
      category, url, handle, wallet: address, username,
      ts: Math.floor(Date.now() / 1000),
    };
    await redis.rpush(keys.seasonContentMine(root), JSON.stringify(entry));
    // Bookkeeping for the admin list; the entry itself is already safe.
    await redis.sadd(keys.seasonContentPeople(), root).catch((e) => console.error("[season/content] people", e));

    const raw = await redis.lrange(keys.seasonContentMine(root), 0, -1).catch(() => []);
    return NextResponse.json({ ok: true, entries: parseContentEntries(raw) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[season/content]", e);
    await undo();
    return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
  }

  async function undo() {
    await Promise.all([
      claimedUrl ? redis!.srem(keys.seasonContentUrls(), postId(url!)!) : null,
      counted ? redis!.hincrby(keys.seasonContentCounts(), tally, -1) : null,
    ]).catch((err) => console.error("[season/content] undo", err));
    claimedUrl = false;
    counted = false;
  }
}
