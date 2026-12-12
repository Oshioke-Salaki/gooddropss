"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Check, Flame, RotateCw } from "lucide-react";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import { usePoll } from "./shared";
import {
  STREAK_WEEKS, STREAK_DAYS_NEEDED, STREAK_CAP_G, STREAK_WEEK_POT_G,
  streakProgress, streakWeekAt, type StreakWeek,
} from "@/lib/huntStreak";

interface Player { root: string; days: string[]; finds: number; qualified: boolean }
interface StreakData {
  ok: boolean;
  phase: "upcoming" | "live" | "ended";
  final: boolean;
  week: StreakWeek;
  shareG: number;
  qualifiedCount: number;
  you: Player | null;
}

const FIRST = STREAK_WEEKS[0], LAST = STREAK_WEEKS[STREAK_WEEKS.length - 1];
/** Shown from two days before week 1 until two days after the last week's payday. */
const SHOW_FROM = FIRST.startsAt - 2 * 86400, SHOW_UNTIL = LAST.endsAt + 3 * 86400;

const dayName = (t: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short" }).format(new Date(t * 1000));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function timeLeft(sec: number): string {
  if (sec <= 0) return "now";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${Math.max(1, m)}m`;
}

async function getStreak(week: number | null, address?: string): Promise<StreakData> {
  const p = new URLSearchParams({ brief: "1" });
  if (week) p.set("week", String(week));
  if (address) p.set("address", address);
  const q = p.toString();
  const r = await fetch(`/api/comp/streak${q ? `?${q}` : ""}`);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/**
 * The hunt streak, for the player: which days this week they've found a drop
 * on, how many more they need, and how the pot is shaping up. Counted from the
 * same data as the payout (GET /api/comp/streak), so what it shows is what's paid.
 */
export function StreakProgress({ address, onSignIn }: { address?: string; onSignIn?: () => void }) {
  // Pre-rendered page: read the clock only in the browser, then each minute.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, []);

  const [data, setData] = useState<StreakData | null>(null);
  const [prev, setPrev] = useState<StreakData | null>(null);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const inWindow = now !== null && now >= SHOW_FROM && now <= SHOW_UNTIL;
  const weekN = now !== null ? streakWeekAt(now).n : null;

  const load = useCallback(async () => {
    if (!weekN) return;
    try {
      const d = await getStreak(weekN, address);
      setData(d); setFailed(false);
    } catch {
      setFailed(true); // keeps whatever loaded before
    }
  }, [weekN, address]);
  useEffect(() => { if (inWindow) void load(); }, [inWindow, load]);
  // Last week's result, for a one-line reminder while the next week runs. It
  // never changes once the week is over, so it's read once, not on every poll.
  useEffect(() => {
    setPrev(null);
    if (!inWindow || !address || !weekN || weekN < 2) return;
    let live = true;
    getStreak(weekN - 1, address).then((d) => { if (live) setPrev(d); }).catch(() => {});
    return () => { live = false; };
  }, [inWindow, address, weekN]);
  usePoll(load, inWindow && data?.phase === "live");

  const week = data?.week ?? (weekN ? STREAK_WEEKS[weekN - 1] : FIRST);
  const progress = useMemo(
    () => (now === null ? null : streakProgress(week, data?.you?.days ?? [], now)),
    [week, data, now],
  );

  if (now !== null && !inWindow) return null;

  const shell = "bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 flex flex-col gap-y-5";

  if (now === null || (!data && !failed)) {
    return (
      <section id="hunt-streak" aria-label="Hunt streak" className={clsx(shell, "mb-6 scroll-mt-28")}>
        <Skeleton className="h-9 w-56" />
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 sm:max-w-xl">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}</div>
        <Skeleton className="h-4 w-64" />
      </section>
    );
  }

  if (!data) {
    return (
      <section id="hunt-streak" aria-label="Hunt streak" className={clsx(shell, "mb-6 scroll-mt-28 items-start")} role="alert">
        <p className="text-lg/none text-heading">Couldn&apos;t load the hunt streak</p>
        <p className="text-sm/[150%] text-nav-muted">Check your connection and try again. Your finds still count while this is down.</p>
        <button type="button" disabled={retrying}
          onClick={async () => { setRetrying(true); await load(); setRetrying(false); }}
          className="h-11 px-5 rounded-full bg-brand text-white text-sm/none flex items-center gap-2 cursor-pointer hover:bg-brand/90 disabled:opacity-70">
          <RotateCw className={clsx("w-4 h-4", retrying && "motion-safe:animate-spin")} strokeWidth={2} />
          {retrying ? "Trying" : "Try again"}
        </button>
      </section>
    );
  }

  const p = progress!;
  const have = STREAK_DAYS_NEEDED - p.need;
  const next = STREAK_WEEKS[week.n]; // the week after this one, if any
  const signedIn = !!address;

  let title: string, body: string;
  if (p.state === "upcoming") {
    title = `The hunt streak starts ${dayName(week.startsAt)}`;
    body = `Find drops on ${STREAK_DAYS_NEEDED} different days between Sunday and Saturday, and share about ${STREAK_WEEK_POT_G.toLocaleString()} G$ with everyone else who does, up to ${STREAK_CAP_G.toLocaleString()} G$ each.`;
  } else if (!signedIn && data.phase === "ended") {
    title = next ? `Week ${week.n} has ended` : "The hunt streak has finished";
    body = `Everyone who found drops on ${STREAK_DAYS_NEEDED} different days that week is paid on ${week.paid}.`;
  } else if (!signedIn) {
    title = `Week ${week.n} is on`;
    body = `Find drops on ${STREAK_DAYS_NEEDED} different days this week to share about ${STREAK_WEEK_POT_G.toLocaleString()} G$, up to ${STREAK_CAP_G.toLocaleString()} G$ each.`;
  } else if (p.state === "qualified") {
    title = `You're in for week ${week.n}`;
    body = `You found drops on ${plural(have, "day")}. Your share is paid on ${week.paid}, straight to your GoodDrops wallet. Extra days don't change it.`;
  } else if (p.state === "on_track") {
    title = `${have} of ${STREAK_DAYS_NEEDED} days`;
    body = have === 0
      ? `Find a drop today to start your streak. You need ${STREAK_DAYS_NEEDED} different days before Saturday ends.`
      : p.cells[6].today
        ? `Find a drop today to reach ${STREAK_DAYS_NEEDED} days.`
        : `${p.foundToday ? "Today counts. " : ""}Find a drop on ${plural(p.need, "more day")} before Saturday ends.`;
  } else if (p.state === "out_of_days") {
    title = `${have} of ${STREAK_DAYS_NEEDED} days`;
    body = next
      ? `There aren't enough days left to reach ${STREAK_DAYS_NEEDED} this week. Week ${next.n} starts ${dayName(next.startsAt)}, and everyone starts again.`
      : `There aren't enough days left to reach ${STREAK_DAYS_NEEDED} in this last week.`;
  } else if (p.state === "ended_qualified") {
    title = `You made it in week ${week.n}`;
    body = `You found drops on ${plural(have, "day")}. Your share is paid on ${week.paid}.`;
  } else {
    title = `Week ${week.n} has ended`;
    body = have > 0
      ? `You found drops on ${have} of ${STREAK_DAYS_NEEDED} days.${next ? "" : " That was the last week of the hunt streak."}`
      : `${next ? "" : "That was the last week of the hunt streak. "}Thanks for hunting this season.`;
  }

  const ended = data.phase === "ended";
  const pot = data.phase === "upcoming" ? null
    : data.qualifiedCount === 0
      ? (ended ? "No one reached 3 days this week." : `No one has reached 3 days yet. Up to ${STREAK_CAP_G.toLocaleString()} G$ each.`)
      : ended
        ? `${plural(data.qualifiedCount, "player")} qualified · ${data.shareG.toLocaleString()} G$ each${data.final ? "" : " (being counted)"}`
        : `${plural(data.qualifiedCount, "player")} qualified so far · about ${data.shareG.toLocaleString()} G$ each right now`;

  const prevLine = prev?.you && prev.phase === "ended" && prev.you.days.length > 0
    ? (prev.you.qualified
      ? `Week ${prev.week.n}: you qualified. Paid on ${prev.week.paid}.`
      : `Week ${prev.week.n}: you found drops on ${prev.you.days.length} of ${STREAK_DAYS_NEEDED} days.`)
    : null;

  const clock = data.phase === "upcoming" ? `Starts in ${timeLeft(week.startsAt - now!)}`
    : data.phase === "live" ? `Ends in ${timeLeft(week.endsAt - now!)}` : null;

  return (
    <section id="hunt-streak" aria-labelledby="hunt-streak-title" className={clsx(shell, "mb-6 scroll-mt-28")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-2 rounded-full bg-brand-soft text-brand px-3.5 py-2.5 text-sm/none">
          <Flame className="w-[18px] h-[18px]" strokeWidth={2} /> Hunt streak
        </span>
        <span className="inline-flex items-center rounded-full bg-surface text-heading px-3.5 py-2.5 text-sm/none">
          Week {week.n} · {week.label}
        </span>
        {clock && <span className="text-sm/none text-nav-muted sm:ml-auto tabular-nums">{clock}</span>}
      </div>

      <div className="flex flex-col gap-y-2">
        <h2 id="hunt-streak-title" className="text-xl/[130%] text-heading">{title}</h2>
        <p className="text-sm/[150%] text-nav-muted max-w-2xl">{body}</p>
      </div>

      <ol className="grid grid-cols-7 gap-1.5 sm:gap-2 sm:max-w-xl" aria-label={`Your days in week ${week.n}`}>
        {p.cells.map((c) => {
          const mine = signedIn && c.found;
          return (
            <li key={c.date}
              aria-label={`${c.weekday} ${c.dayOfMonth}${mine ? ", found a drop" : c.today ? ", today" : ""}`}
              className={clsx(
                "h-16 rounded-2xl flex flex-col items-center justify-center gap-1 min-w-0",
                mine ? "bg-brand text-white"
                  : c.today && data.phase === "live" ? "bg-white text-heading ring-2 ring-inset ring-brand"
                  : c.past || ended ? "bg-surface text-nav-muted/70" : "bg-surface text-nav-muted",
              )}>
              <span className="text-xs/none">{c.weekday}</span>
              {mine
                ? <Check className="w-5 h-5" strokeWidth={2.5} aria-hidden />
                : <span className="text-base/none tabular-nums">{c.dayOfMonth}</span>}
            </li>
          );
        })}
      </ol>

      {(pot || prevLine) && (
        <div className="flex flex-col gap-y-1.5 text-sm/[150%]">
          {pot && <p className="text-heading">{pot}</p>}
          {prevLine && <p className="text-nav-muted">{prevLine}</p>}
        </div>
      )}

      {!signedIn && p.state !== "upcoming" && onSignIn && (
        <button type="button" onClick={onSignIn}
          className="h-11 w-full sm:w-fit px-5 rounded-full bg-brand text-white text-sm/none cursor-pointer hover:bg-brand/90">
          Sign in to see your days
        </button>
      )}

      <p className="text-xs/[150%] text-nav-muted">
        Only drops worth 100 G$ or more, hidden by someone else, count. Days are in Nigeria time.
        A find shows here within a couple of minutes.{failed ? " Couldn't update just now; this is the last count we loaded." : ""}
      </p>
    </section>
  );
}
