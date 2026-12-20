// How Wrapped is doing: opens, finishes, shares and ratings, for the admin page.
// Counters only; nothing here slows the story down or blocks it.
import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { REF_ADDR_RE } from "@/lib/referral";
import { WRAPPED_YEAR } from "./stats";

export type WrappedEventKind = "open" | "view" | "finish" | "share";
const KINDS: WrappedEventKind[] = ["open", "view", "finish", "share"];

export interface WrappedEvent { kind: WrappedEventKind; address: string }
export interface Feedback { rating: number; text: string; at: number }
export interface FeedbackEntry extends Feedback { address: string }

export const FEEDBACK_MAX = 400;

/** Checks a posted event. Null when it isn't one we count. */
export function parseEvent(body: unknown): WrappedEvent | null {
  const b = body as { kind?: unknown; address?: unknown } | null;
  if (!b || !KINDS.includes(b.kind as WrappedEventKind)) return null;
  if (typeof b.address !== "string" || !REF_ADDR_RE.test(b.address)) return null;
  return { kind: b.kind as WrappedEventKind, address: b.address.toLowerCase() };
}

/** Checks a posted rating: 1 to 5 stars, optional words, trimmed and capped. */
export function parseFeedback(body: unknown, now: number): (Feedback & { address: string }) | null {
  const b = body as { rating?: unknown; text?: unknown; address?: unknown } | null;
  if (!b || typeof b.address !== "string" || !REF_ADDR_RE.test(b.address)) return null;
  const rating = Number(b.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  const text = typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim().slice(0, FEEDBACK_MAX) : "";
  return { address: b.address.toLowerCase(), rating, text, at: now };
}

const lagosDay = (ms: number) => new Date(ms + 3600_000).toISOString().slice(0, 10);

export async function recordEvent(redis: Redis, e: WrappedEvent, now = Date.now(), year = WRAPPED_YEAR) {
  const p = redis.pipeline();
  p.hincrby(keys.wrappedCount(year), e.kind, 1);
  if (e.kind === "open") {
    p.sadd(keys.wrappedOpeners(year), e.address);
    p.hincrby(keys.wrappedDays(year), lagosDay(now), 1);
  }
  if (e.kind === "finish") p.sadd(keys.wrappedFinishers(year), e.address);
  await p.exec();
}

/** One rating per wallet: a second one replaces the first. */
export async function saveFeedback(redis: Redis, f: Feedback & { address: string }, year = WRAPPED_YEAR) {
  const { address, ...rest } = f;
  await redis.hset(keys.wrappedFeedback(year), { [address]: JSON.stringify(rest) });
}

export interface FeedbackSummary {
  count: number;
  average: number | null;
  /** How many gave 1, 2, 3, 4 and 5 stars. */
  stars: [number, number, number, number, number];
  /** Newest first, only those who wrote something. */
  comments: FeedbackEntry[];
}

export function summarizeFeedback(entries: FeedbackEntry[], limit = 100): FeedbackSummary {
  const stars: FeedbackSummary["stars"] = [0, 0, 0, 0, 0];
  let sum = 0;
  for (const e of entries) { stars[e.rating - 1]++; sum += e.rating; }
  return {
    count: entries.length,
    average: entries.length ? Math.round((sum / entries.length) * 10) / 10 : null,
    stars,
    comments: entries.filter((e) => e.text).sort((a, b) => b.at - a.at).slice(0, limit),
  };
}

export interface WrappedReport {
  year: number;
  opens: number;          // every time someone opened their own
  people: number;         // different people who opened their own
  finished: number;       // of them, how many reached the last card
  views: number;          // opens of someone else's shared Wrapped
  shares: number;
  days: { date: string; opens: number }[];
  feedback: FeedbackSummary;
}

export async function loadReport(redis: Redis, year = WRAPPED_YEAR): Promise<WrappedReport> {
  const [count, people, finished, days, fb] = await Promise.all([
    redis.hgetall<Record<string, number>>(keys.wrappedCount(year)),
    redis.scard(keys.wrappedOpeners(year)),
    redis.scard(keys.wrappedFinishers(year)),
    redis.hgetall<Record<string, number>>(keys.wrappedDays(year)),
    redis.hgetall<Record<string, Feedback | string>>(keys.wrappedFeedback(year)),
  ]);
  const entries: FeedbackEntry[] = Object.entries(fb ?? {}).flatMap(([address, v]) => {
    try {
      const f = (typeof v === "string" ? JSON.parse(v) : v) as Feedback;
      return f && f.rating >= 1 && f.rating <= 5 ? [{ address, ...f }] : [];
    } catch { return []; }
  });
  return {
    year,
    opens: Number(count?.open ?? 0),
    people,
    finished,
    views: Number(count?.view ?? 0),
    shares: Number(count?.share ?? 0),
    days: Object.entries(days ?? {}).map(([date, n]) => ({ date, opens: Number(n) })).sort((a, b) => a.date.localeCompare(b.date)),
    feedback: summarizeFeedback(entries),
  };
}
