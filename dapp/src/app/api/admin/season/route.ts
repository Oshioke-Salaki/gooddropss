import { NextResponse } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { isAdminAuthed } from "@/lib/adminAuth";
import { parseContentEntries, parseFeedbackEntry, personOfField, type FeedbackEntry } from "@/lib/seasonForms";

export const runtime = "nodejs";

// GET /api/admin/season → every feedback answer and content entry this season.
export async function GET() {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const redis = getRedis();
  if (!redis) return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });

  try {
    const [player, people] = await Promise.all([
      redis.hgetall<Record<string, unknown>>(keys.seasonFeedback("player")),
      redis.smembers(keys.seasonContentPeople()),
    ]);

    // One round trip for every entrant's list.
    let content: ReturnType<typeof parseContentEntries> = [];
    if (people.length) {
      const p = redis.pipeline();
      for (const who of people) p.lrange(keys.seasonContentMine(who), 0, -1);
      content = (await p.exec()).flatMap((r) => parseContentEntries(r));
    }

    // A person can answer more than once; each answer carries who sent it.
    const answers = (h: Record<string, unknown> | null) =>
      Object.entries(h ?? {}).flatMap(([field, raw]) => {
        const e = parseFeedbackEntry(raw);
        return e ? [{ ...e, person: personOfField(field) }] : [];
      });
    const byTime = (a: { ts: number }, b: { ts: number }) => b.ts - a.ts;
    return NextResponse.json({
      player: answers(player).sort(byTime),
      content: content.sort(byTime),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[admin/season]", e);
    return NextResponse.json({ error: "Couldn't load entries" }, { status: 500 });
  }
}
