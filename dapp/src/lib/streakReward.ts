// Hunt streak rewards: what a paid player is told the next time they open the app.
// The pay script stores one record per person per week once the payment confirms;
// the app shows the newest week this phone hasn't shown yet, once.
import { STREAK_DAYS_NEEDED, STREAK_WEEKS, type StreakWeek } from "@/lib/huntStreak";

export interface StreakReward {
  week: number;
  /** "13 to 19 Dec" */
  label: string;
  g: number;
  /** Days with a counted find that week. */
  days: number;
  paidAt: string;
  txHash: string;
}

/** A stored record, or null when it's missing or malformed. */
export function parseStreakReward(v: unknown): StreakReward | null {
  const r = (typeof v === "string" ? safeJson(v) : v) as Partial<StreakReward> | null;
  if (!r || typeof r !== "object") return null;
  if (!Number.isInteger(r.week) || !STREAK_WEEKS.some((w) => w.n === r.week)) return null;
  if (typeof r.g !== "number" || !(r.g > 0)) return null;
  return {
    week: r.week!, label: typeof r.label === "string" ? r.label : weekOf(r.week!)!.label, g: Math.floor(r.g),
    days: Number.isInteger(r.days) ? r.days! : STREAK_DAYS_NEEDED,
    paidAt: typeof r.paidAt === "string" ? r.paidAt : "", txHash: typeof r.txHash === "string" ? r.txHash : "",
  };
}

/** The newest reward newer than the last week this phone showed; null when there's nothing new. */
export function rewardToShow(rewards: StreakReward[], lastSeenWeek: number): StreakReward | null {
  return [...rewards].filter((r) => r.week > lastSeenWeek).sort((a, b) => b.week - a.week)[0] ?? null;
}

/** The week after a paid one, for "keep it up"; null after the last week. */
export function nextStreakWeek(week: number): StreakWeek | null {
  return weekOf(week + 1);
}

const weekOf = (n: number) => STREAK_WEEKS.find((w) => w.n === n) ?? null;
function safeJson(v: string): unknown { try { return JSON.parse(v); } catch { return null; } }
