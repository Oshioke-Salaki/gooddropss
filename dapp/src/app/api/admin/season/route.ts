import { NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { isAdminAuthed } from "@/lib/adminAuth";
import { parseContentEntries, parseFeedbackEntry, type FeedbackEntry } from "@/lib/seasonForms";

export const runtime = "nodejs";

// GET /api/admin/season → every feedback answer and content entry this season.
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  try {
    const [player, stuck, people] = await Promise.all([
      redis.hgetall<Record<string, unknown>>(keys.seasonFeedback("player")),
      redis.hgetall<Record<string, unknown>>(keys.seasonFeedback("stuck")),
      redis.smembers(keys.seasonContentPeople()),
    ]);

    // One round trip for every entrant's list.
    let content: ReturnType<typeof parseContentEntries> = [];
    if (people.length) {
      const p = redis.pipeline();
      for (const who of people) p.lrange(keys.seasonContentMine(who), 0, -1);
      content = (await p.exec()).flatMap((r) => parseContentEntries(r));
    }

    const answers = (h: Record<string, unknown> | null) =>
      Object.values(h ?? {}).map(parseFeedbackEntry).filter((v): v is FeedbackEntry => !!v);
    const byTime = (a: { ts: number }, b: { ts: number }) => b.ts - a.ts;
    return NextResponse.json({
      player: answers(player).sort(byTime),
      stuck: answers(stuck).sort(byTime),
      content: content.sort(byTime),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/season]", e);
    return NextResponse.json({ error: "Couldn't load entries" }, { status: 500 });
  }
}
