// Claude's read of one player's trail, for the team. SERVER ONLY. Runs only when
// someone presses the button, and the answer is kept until the player's money
// moves again, so looking twice costs nothing.

import Anthropic from "@anthropic-ai/sdk";
import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import type { MoneyReport } from "./report";
import { askFacts, withNames } from "./trail";

const MODEL = "claude-opus-5-5";
const DAILY_CAP = 100;
const KEEP_S = 86_400;

export interface Opinion { decision: "send" | "wait" | "dont_send"; summary: string; reasons: string[]; check: string }

const SYSTEM = `You help the small team behind GoodDrops decide whether to send a player more G$.

GoodDrops is a real-world treasure hunt app. Players hide "drops" of G$ (GoodDollar, real money) at real places for other people to find. The team sends some players G$ (a "top-up") so they can hide drops for others. The team wants to know: is this player using it for drops, holding on to it, or moving it elsewhere?

You get one player's numbers as JSON, worked out from complete records. "hid" is G$ put in a drop, "tookback" is G$ returned from their own drop, "found" is a drop they found, "ubi" is their daily G$, "prize" is a reward they won, "app_in" and "app_out" are wallets or apps we don't recognise.

How to judge:
- Money is interchangeable. Players also earn their own G$ from finds, prizes and daily G$, and may spend or cash that out freely. It only matters if the top-up itself didn't go into drops. "topUpIfTheirOwnMoneyIsSpentFirst" is the fair way to see that: never count a cash-out against them when their own G$ covered it.
- Drops found by many different people are a good sign. Most drops found by one person within minutes, the player finding that same person's drops in return, or finders sending G$ back to the player, may mean the drops only passed money between friends. A drop for one person can also be an honest gift.
- Paying at shops ("shop") is a normal use of G$ in the app, but it isn't hiding drops. Say so plainly.
- A top-up less than a day old says little. Unfound drops are normal.
- With thin evidence, say so and choose "wait".

This is about a real person, and a teammate makes the final decision. Describe what the money did. Never call them a thief, scammer or cheat, and never guess at their motives.

Write for a busy teammate in short, plain English sentences. No blockchain words, no emojis, no markdown. Use only numbers from the JSON, with commas for thousands, and write amounts like "1,000 G$". Refer to other people exactly as the JSON does, one by one ("Person A and Person B", never "Persons A and B") and to the player as "they".
- decision: "send" (it's fine to send more), "wait" (not yet, or not enough to go on), "dont_send" (the last top-up mostly didn't go into drops).
- summary: one or two sentences with the answer first.
- reasons: 2 to 4 facts that decided it, each one short sentence.
- check: one thing the teammate could ask or look at before deciding, or an empty string.`;

const SCHEMA = {
  type: "object",
  properties: {
    decision: { type: "string", enum: ["send", "wait", "dont_send"] },
    summary: { type: "string" },
    reasons: { type: "array", items: { type: "string" } },
    check: { type: "string" },
  },
  required: ["decision", "summary", "reasons", "check"],
  additionalProperties: false,
} as const;

let client: Anthropic | null = null;

export type AskResult = { ok: true; opinion: Opinion; saved: boolean } | { ok: false; error: string };

export async function askClaude(redis: Redis, r: MoneyReport): Promise<AskResult> {
  if (!r.since) return { ok: false, error: "There's no G$ from you to look at yet." };
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, error: "Claude isn't set up here." };
  const newest = r.events[0]?.id ?? "";
  const live = r.drops.filter((d) => d.status === "live").length;
  const key = keys.playerMoneyAsk(r.root, `2|${r.since.topUp.id}|${newest}|${r.drops.length}|${live}`);
  const kept = await redis.get<Opinion>(key);
  if (kept) return { ok: true, opinion: kept, saved: true };

  const day = keys.playerMoneyAsked(new Date().toISOString().slice(0, 10));
  const n = await redis.incr(day);
  if (n === 1) await redis.expire(day, 2 * 86_400);
  if (n > DAILY_CAP) return { ok: false, error: "That's enough questions for today. The numbers above still work." };

  const topUp = r.since.topUp;
  const { facts, names } = askFacts(r.since, r.events, r.drops, r.balanceG, r.at, {
    verified: r.verified, earlierTopUpsG: r.topUps.filter((t) => t.ts < topUp.ts).reduce((t, x) => t + x.g, 0),
  });
  try {
    client ??= new Anthropic({ timeout: 45_000, maxRetries: 1 });
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 3000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(facts) }],
    });
    console.info("[player-money] claude tokens", res.usage.input_tokens, res.usage.output_tokens);
    const text = res.content.find((b) => b.type === "text");
    if (res.stop_reason !== "end_turn" || text?.type !== "text") return { ok: false, error: "Claude couldn't answer this one. Try again." };
    const o = JSON.parse(text.text) as Opinion;
    const opinion: Opinion = {
      decision: o.decision, summary: withNames(o.summary, names),
      reasons: o.reasons.slice(0, 4).map((x) => withNames(x, names)), check: withNames(o.check, names),
    };
    await redis.set(key, opinion, { ex: KEEP_S });
    return { ok: true, opinion, saved: false };
  } catch (e) {
    console.error("[player-money] claude", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return { ok: false, error: "Claude didn't answer. Try again in a moment." };
  }
}
