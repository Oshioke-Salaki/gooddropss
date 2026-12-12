// The hunt streak (December season): find drops on 3 different days in a week
// and share that week's pot equally with everyone else who did, up to a cap.
//
// Rules, as announced:
//   • Weeks run Sunday to Saturday in Nigeria time: 13 to 19 Dec, 20 to 26 Dec,
//     27 Dec to 2 Jan. A "day" is a calendar day in Nigeria time.
//   • A find counts when the drop was worth at least 100 G$ and was hidden by
//     someone else (another person, not another wallet of the same person).
//   • Every verified player takes part; there is no separate entry. Claiming a
//     drop already requires GoodDollar verification on-chain, so every claim
//     here is by a verified person.
//   • The pot is shared equally by everyone who qualified, capped per person.
//   • Paused players (proven location faking) can't qualify.
// Pure: the data is read by the API route and passed in.

const WAT_OFFSET_SEC = 3600; // Nigeria is UTC+1 all year
const wat = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, -1) / 1000;
const G = 10n ** 18n;

export const STREAK_MIN_DROP_WEI = 100n * G;
export const STREAK_DAYS_NEEDED = 3;
/** Whole G$ per week and per person. */
export const STREAK_WEEK_POT_G = 67_000;
export const STREAK_CAP_G = 2_000;

export interface StreakWeek { n: number; startsAt: number; endsAt: number; label: string; paid: string }

export const STREAK_WEEKS: StreakWeek[] = [
  { n: 1, startsAt: wat(2026, 12, 13), endsAt: wat(2026, 12, 20), label: "13 to 19 Dec", paid: "Monday 21 December" },
  { n: 2, startsAt: wat(2026, 12, 20), endsAt: wat(2026, 12, 27), label: "20 to 26 Dec", paid: "Monday 28 December" },
  { n: 3, startsAt: wat(2026, 12, 27), endsAt: wat(2027, 1, 3), label: "27 Dec to 2 Jan", paid: "Monday 4 January" },
];

/** The week running at `now`; else the last one that has ended; else the first. */
export function streakWeekAt(now: number): StreakWeek {
  return STREAK_WEEKS.find((w) => now >= w.startsAt && now < w.endsAt)
    ?? [...STREAK_WEEKS].reverse().find((w) => now >= w.endsAt)
    ?? STREAK_WEEKS[0];
}

/** "2026-12-14": the Nigeria-time calendar day of a unix time. */
export function watDay(t: number): string {
  return new Date((t + WAT_OFFSET_SEC) * 1000).toISOString().slice(0, 10);
}

/** One claim, with both sides already resolved to one identity per person. */
export interface StreakClaim { claimer: string; dropper: string; amountWei: bigint; at: number }

export interface StreakPlayer {
  root: string;
  /** Days with a counted find, oldest first. */
  days: string[];
  /** Counted finds this week. */
  finds: number;
  /** Different people whose drops they found. One means all their finds came from one hider. */
  hiders: number;
  qualified: boolean;
}

export interface StreakResult {
  week: StreakWeek;
  players: StreakPlayer[];
  qualified: StreakPlayer[];
  /** Whole G$ each qualifier gets: the pot shared equally, capped. */
  shareG: number;
  totalG: number;
}

/** Equal share of the pot, rounded down to whole G$, never above the cap. */
export function streakShare(qualifiers: number, potG = STREAK_WEEK_POT_G, capG = STREAK_CAP_G): number {
  return qualifiers > 0 ? Math.min(capG, Math.floor(potG / qualifiers)) : 0;
}

export function countStreakWeek(claims: StreakClaim[], week: StreakWeek, paused: Set<string> = new Set()): StreakResult {
  const days = new Map<string, Set<string>>();
  const hiders = new Map<string, Set<string>>();
  const finds = new Map<string, number>();
  for (const c of claims) {
    if (c.at < week.startsAt || c.at >= week.endsAt) continue;
    if (c.amountWei < STREAK_MIN_DROP_WEI) continue;
    if (!c.claimer || c.claimer === c.dropper) continue;
    (days.get(c.claimer) ?? days.set(c.claimer, new Set()).get(c.claimer)!).add(watDay(c.at));
    (hiders.get(c.claimer) ?? hiders.set(c.claimer, new Set()).get(c.claimer)!).add(c.dropper);
    finds.set(c.claimer, (finds.get(c.claimer) ?? 0) + 1);
  }
  const players: StreakPlayer[] = [...days.entries()].map(([root, d]) => ({
    root,
    days: [...d].sort(),
    finds: finds.get(root) ?? 0,
    hiders: hiders.get(root)?.size ?? 0,
    qualified: d.size >= STREAK_DAYS_NEEDED && !paused.has(root),
  }));
  players.sort((a, b) => b.days.length - a.days.length || b.finds - a.finds || a.root.localeCompare(b.root));
  const qualified = players.filter((p) => p.qualified);
  const shareG = streakShare(qualified.length);
  return { week, players, qualified, shareG, totalG: shareG * qualified.length };
}

export type StreakState = "upcoming" | "on_track" | "qualified" | "out_of_days" | "ended_qualified" | "ended_short";

export interface StreakProgress {
  state: StreakState;
  /** More days with a find needed to qualify (0 once qualified). */
  need: number;
  /** Days still open this week on which a new day could be added (today counts if no find yet). */
  daysLeft: number;
  foundToday: boolean;
  /** The week's seven days, Sunday first. */
  cells: { date: string; weekday: string; dayOfMonth: number; found: boolean; today: boolean; past: boolean }[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Where a player stands in a week, from the days they've found on. Pure. */
export function streakProgress(week: StreakWeek, days: string[], now: number): StreakProgress {
  const today = watDay(now);
  const found = new Set(days);
  const cells = Array.from({ length: 7 }, (_, i) => {
    const date = watDay(week.startsAt + i * 86400);
    return { date, weekday: WEEKDAYS[i], dayOfMonth: Number(date.slice(8)), found: found.has(date), today: date === today, past: date < today };
  });
  const have = cells.filter((c) => c.found).length;
  const need = Math.max(0, STREAK_DAYS_NEEDED - have);
  const live = now >= week.startsAt && now < week.endsAt;
  const daysLeft = live ? cells.filter((c) => c.date > today || (c.date === today && !c.found)).length : 0;
  const state: StreakState =
    now < week.startsAt ? "upcoming"
    : !live ? (need === 0 ? "ended_qualified" : "ended_short")
    : need === 0 ? "qualified"
    : need > daysLeft ? "out_of_days"
    : "on_track";
  return { state, need, daysLeft, foundToday: found.has(today) && live, cells };
}
