// Claude writes each player's Wrapped words from their numbers. Server only.
// One short call per player per year, cached in Redis by lib/wrapped/load, and
// checked by checkWords before anyone sees it; on any problem the player gets
// the hand-written words instead, so Wrapped never waits on or breaks because
// of the model.

import Anthropic from "@anthropic-ai/sdk";
import { checkWords, QUIP_KEYS, type WrappedWords } from "@/lib/wrapped/copy";
import { distanceLike, type WrappedStats } from "@/lib/wrapped/stats";

const MODEL = "claude-opus-5-5";

const SYSTEM = `You write the words for GoodDrops Wrapped, a fun end-of-year recap in the style of Spotify Wrapped.

GoodDrops is a real-world treasure hunt app. Players walk to real places to find "drops" of G$ (GoodDollar, real money that other players hide), hide their own drops with clues and riddles for others to find, spend G$ at local shops called GoodSpots, invite friends, earn badges and keep daily streaks. Most players are young Nigerians, many of them students; some are elsewhere.

You get one player's numbers for the year as JSON. Write their recap: warm, witty and specific to them, the way a funny friend would tease you about your year. Playful roasting is welcome; never mean, never about their looks, money troubles, religion, gender or anything personal beyond the numbers.

Rules:
- Use only the facts in the JSON. Never invent numbers, places, people or events. Any number you write must appear in the JSON exactly (you may round decimals it gives).
- Plain everyday English that reads well to a Nigerian audience. Light Nigerian flavour is welcome; no heavy pidgin.
- No blockchain or crypto words (no blockchain, crypto, token, gas, transaction, wallet address, web3, NFT, Celo). "G$", "drop", "hunt", "find", "hide" and "shop" are fine.
- No emojis, no hashtags, no markdown.
- Write numbers of 1,000 or more with commas (71,940, not 71940). Write dates in words (19 August), never as digits.
- persona: a title for their year that starts with "The", 2 to 5 words, at most 40 characters, and fits their strongest trait (the JSON's persona field is a hint, not a must).
- personaLine: one sentence under the title, at most 110 characters.
- quips: one line per slide, at most 110 characters, that reacts to that slide's numbers. Use an empty string for a slide whose section in "slides" is false.
  found: what they found. travel: how far they went (distance is straight lines between finds, so treat it as "at least"). rhythm: when they hunt (hours, days, speed). hid: drops they hid for others. shops: G$ spent at GoodSpots. squad: friends, badges and streaks.
- goals: exactly 3 playful, doable goals for next year, each at most 85 characters, based on what they did least.
- shareLine: a first-person post for X about their year, at most 180 characters, that makes friends want to try GoodDrops. No link, no hashtags.`;

const SCHEMA = {
  type: "object",
  properties: {
    persona: { type: "string" },
    personaLine: { type: "string" },
    quips: {
      type: "object",
      properties: Object.fromEntries(QUIP_KEYS.map((k) => [k, { type: "string" }])),
      required: [...QUIP_KEYS],
      additionalProperties: false,
    },
    goals: { type: "array", items: { type: "string" } },
    shareLine: { type: "string" },
  },
  required: ["persona", "personaLine", "quips", "goals", "shareLine"],
  additionalProperties: false,
} as const;

/** What the model sees: the numbers, which slides show, and nothing identifying. */
export function promptFacts(s: WrappedStats) {
  const like = distanceLike(s.travel.km);
  return {
    year: s.year,
    persona: s.persona,
    activeDays: s.activeDays,
    // Another player's wallet and name never go to the model; only how many.
    found: { ...s.found, topHider: s.found.topHider ? { finds: s.found.topHider.count } : null },
    hid: { ...s.hid, topFinders: s.hid.topFinders.map((p) => ({ finds: p.count })) },
    firstDropEverHidden: s.firstHide && { g: s.firstHide.g, riddle: s.firstHide.riddle, foundAfterSec: s.firstHide.foundAfterSec },
    travel: { ...s.travel, roughlyLike: like ? `${like.n} ${like.unit}` : null },
    // A date in words, so the model never copies a raw 2026-08-19 into the copy.
    rhythm: { ...s.rhythm, busiestDay: s.rhythm.busiestDay && { ...s.rhythm.busiestDay, date: dayInWords(s.rhythm.busiestDay.date) } },
    shops: s.shops,
    friendsBroughtIn: s.friends,
    badgesEarned: s.badges,
    bestDailyStreak: s.bestStreak,
    rank: s.rank,
    slides: {
      found: s.found.count > 0,
      travel: s.travel.km >= 0.1,
      rhythm: s.found.count >= 2,
      hid: s.hid.count > 0,
      shops: s.shops.visits > 0,
      squad: s.friends + s.badges + s.bestStreak > 0,
    },
  };
}

function dayInWords(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
}

let client: Anthropic | null = null;
function anthropic(): Anthropic | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  return (client ??= new Anthropic({ timeout: 40_000, maxRetries: 1 }));
}

/** True when a key is set, so callers skip their cost guards when nothing can be written. */
export function canWrite(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

/** Claude's words for this year, already checked; null means use the fallback. */
export async function writeWords(s: WrappedStats): Promise<WrappedWords | null> {
  const c = anthropic();
  if (!c) return null;
  try {
    const res = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(promptFacts(s)) }],
    });
    if (res.stop_reason !== "end_turn") return null;
    const text = res.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return null;
    return checkWords(JSON.parse(text.text), s);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) console.warn("[wrapped/ai] rate limited");
    else if (e instanceof Anthropic.APIError) console.error("[wrapped/ai]", e.status, e.message);
    else console.error("[wrapped/ai]", e instanceof Error ? e.message : e);
    return null;
  }
}
