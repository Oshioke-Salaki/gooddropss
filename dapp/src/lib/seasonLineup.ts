// Every competition in the December season, for the lineup on /competition.
// Times are unix seconds; every label is in WAT, as on the flyers.

import { CONTENT_CLOSES, FEEDBACK_CLOSES, SEASON_FORMS_OPEN } from "@/lib/seasonForms";

const wat = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h - 1, min) / 1000;

export type LineupId = "points" | "referrals" | "content" | "feedback" | "streak" | "welcome";

export interface LineupItem {
  id: LineupId;
  title: string;
  prize: string;
  blurb: string;
  /** Windows it runs in; a gap between them is a break (points race 1 and 2). */
  windows: { opens: number; closes: number; label: string; paid?: string }[];
  /** Runs all the time, outside the season's dates (the welcome chest). */
  always?: boolean;
  /** Where the card goes: a board tab on this page, a form page, or a section on this page. */
  to: { tab: "points" | "referrals" } | { href: string } | { scroll: string } | null;
}

const OPEN = SEASON_FORMS_OPEN; // Sat 12 Dec, 10:00 WAT

export const LINEUP: LineupItem[] = [
  {
    id: "points", title: "Points races", prize: "650,000 G$",
    blurb: "Top 10 in each race. Drop, find, bring friends and buy from shops to score.",
    windows: [
      { opens: OPEN, closes: wat(2026, 12, 21) - 1, label: "Race 1", paid: "Monday 21 December" },
      { opens: wat(2026, 12, 23, 9), closes: wat(2027, 1, 4) - 1, label: "Race 2", paid: "Monday 4 January" },
    ],
    to: { tab: "points" },
  },
  {
    id: "referrals", title: "Referral races", prize: "4,500 G$ a friend",
    blurb: "With GoodCash. Unlocks at 3 friends, no limit, paid automatically.",
    windows: [
      { opens: OPEN, closes: wat(2026, 12, 23, 9) - 1, label: "Race 1" },
      { opens: wat(2026, 12, 23, 9), closes: wat(2027, 1, 4) - 1, label: "Race 2" },
    ],
    to: { tab: "referrals" },
  },
  {
    id: "content", title: "Content competition", prize: "300,000 G$",
    blurb: "With GoodCash, on X only. Videos, threads and cash-out stories about GoodDrops.",
    windows: [{ opens: OPEN, closes: CONTENT_CLOSES, label: "" }],
    to: { href: "/content" },
  },
  {
    id: "feedback", title: "Feedback challenge", prize: "100,000 G$",
    blurb: "Five minutes of honest answers. Most prizes are drawn at random.",
    windows: [{ opens: OPEN, closes: FEEDBACK_CLOSES, label: "" }],
    to: { href: "/feedback" },
  },
  {
    id: "streak", title: "Hunt streak", prize: "67,000 G$ a week",
    blurb: "Find drops on 3 different days in a week and share about 67,000 G$. Counts by itself once you're verified.",
    windows: [{ opens: wat(2026, 12, 13), closes: wat(2027, 1, 3) - 1, label: "" }],
    to: { scroll: "hunt-streak" },
  },
  {
    id: "welcome", title: "Welcome chest", prize: "150 to 1,500 G$",
    blurb: "For new players: get verified and open a chest hidden right where you're standing.",
    windows: [], always: true,
    to: { href: "/" },
  },
];

const day = (sec: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" }).format(new Date(sec * 1000));
const dayLong = (sec: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short" }).format(new Date(sec * 1000));

export type LineupState = "soon" | "live" | "break" | "ended";

/** Where a competition stands right now, and a short line saying so. */
export function lineupStatus(item: LineupItem, now: number): { state: LineupState; text: string } {
  if (item.always) return { state: "live", text: "Always on" };
  const w = item.windows;
  const live = w.find((x) => now >= x.opens && now <= x.closes);
  if (live) return { state: "live", text: `${live.label ? `${live.label} · ` : ""}until ${day(live.closes)}` };
  const next = w.find((x) => now < x.opens);
  if (next) {
    const first = next === w[0];
    return first
      ? { state: "soon", text: `Starts ${dayLong(next.opens)}` }
      : { state: "break", text: `${next.label} starts ${dayLong(next.opens)}` };
  }
  return { state: "ended", text: "Ended" };
}

export interface PointsRace {
  label: string;
  /** "12 Dec to 20 Dec" */
  dates: string;
  /** When its winners are paid, e.g. "Monday 21 December". */
  paid: string | null;
  /** The race after this one, if there is one. */
  next: { label: string; opens: number; short: string } | null;
}

/**
 * Which points race a board config belongs to, matched on its start (the admin
 * may nudge the time, so anything within two days counts). Null when the dates
 * don't match a race in the lineup: the board then shows no race details.
 */
export function pointsRaceFor(startsAt: number): PointsRace | null {
  const races = LINEUP.find((i) => i.id === "points")!.windows;
  const i = races.findIndex((w) => Math.abs(w.opens - startsAt) <= 2 * 86400);
  if (i < 0) return null;
  const w = races[i], n = races[i + 1];
  return {
    label: w.label,
    dates: `${day(w.opens)} to ${day(w.closes)}`,
    paid: w.paid ?? null,
    next: n ? { label: n.label, opens: n.opens, short: dayLong(n.opens) } : null,
  };
}

/** When the December season's last competition closes, and when its last prizes go out. */
export const SEASON_ENDS = Math.max(...LINEUP.flatMap((i) => i.windows.map((w) => w.closes)));
export const SEASON_FINAL_PAYDAY = "Monday 4 January";
