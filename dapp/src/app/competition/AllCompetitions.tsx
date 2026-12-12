"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, Clapperboard, Flame, Gift, MessageSquareText, Trophy, UserPlus, type LucideIcon } from "lucide-react";
import { LINEUP, lineupStatus, type LineupId, type LineupItem } from "@/lib/seasonLineup";

const ICONS: Record<LineupId, LucideIcon> = {
  points: Trophy, referrals: UserPlus, content: Clapperboard, feedback: MessageSquareText, streak: Flame, welcome: Gift,
};

const ACTION: Record<LineupId, string> = {
  points: "Leaderboard", referrals: "Leaderboard", content: "Enter your post", feedback: "Give feedback", streak: "See your days", welcome: "Open the map",
};

/**
 * Every competition in the season on one row, so nothing is hidden behind a
 * tab: points and referrals open their board below, the forms open their page,
 * and the hunt streak scrolls to the player's progress below.
 * Scrolls sideways on phones and tablets so it never pushes the boards far
 * down; two rows of three from laptop width.
 */
export function AllCompetitions({ onPick }: { onPick: (tab: "points" | "referrals") => void }) {
  // The page is pre-rendered, so the time is only read in the browser: the
  // statuses fill in after mount (a same-size placeholder until then) instead of
  // baking the build time into the HTML. Re-checked each minute after that, so a
  // card flips to live or ended without a reload.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, []);
  return (
    <section aria-labelledby="all-comps" className="mb-6">
      <h2 id="all-comps" className="text-xl/none text-heading mb-4">All competitions this season</h2>
      <div className="-mx-4 px-4 scroll-px-4 lg:mx-0 lg:px-0 flex lg:grid lg:grid-cols-3 gap-3 overflow-x-auto lg:overflow-visible snap-x snap-mandatory pb-1
        [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {LINEUP.map((item) => <Card key={item.id} item={item} now={now} onPick={onPick} />)}
      </div>
    </section>
  );
}

function Card({ item, now, onPick }: { item: LineupItem; now: number | null; onPick: (tab: "points" | "referrals") => void }) {
  const Icon = ICONS[item.id];
  const status = now === null ? null : lineupStatus(item, now);
  const ended = status?.state === "ended";
  const body = (
    <>
      <span className={clsx("w-10 h-10 rounded-full flex items-center justify-center shrink-0",
        ended ? "bg-surface text-nav-muted" : "bg-brand-soft text-brand")}>
        <Icon className="w-5 h-5" strokeWidth={2} />
      </span>
      <p className="mt-4 text-base/none text-heading">{item.title}</p>
      <p className={clsx("mt-2 text-xl/none tabular-nums", ended ? "text-nav-muted" : "text-heading")}>{item.prize}</p>
      {/* Its own line, so the dates always show in full and can wrap on narrow cards. */}
      {status ? (
        <span className={clsx("mt-3 self-start max-w-full px-3 py-1.5 rounded-2xl text-xs/[130%] inline-flex items-start gap-1.5",
          status.state === "live" ? "bg-brand-soft text-brand" : "bg-surface text-nav-muted")}>
          {status.state === "live" && <span aria-hidden className="mt-[4px] w-1.5 h-1.5 rounded-full bg-brand shrink-0 motion-safe:animate-pulse" />}
          <span>{status.state === "live" && !item.always ? `Live, ${status.text}` : status.text}</span>
        </span>
      ) : (
        <span aria-hidden className="mt-3 h-[27px] w-32 rounded-2xl bg-surface animate-pulse" />
      )}
      <p className="mt-3 text-sm/[140%] text-nav-muted flex-1">{item.blurb}</p>
      <span className={clsx("mt-4 text-sm/none flex items-center gap-1.5", item.to && !ended ? "text-brand" : "text-nav-muted")}>
        {ended ? "Finished" : ACTION[item.id]}
        {item.to && !ended && <ArrowRight className="w-4 h-4 motion-safe:transition-transform group-hover:translate-x-0.5" strokeWidth={2} />}
      </span>
    </>
  );
  const cls = clsx(
    "group snap-start shrink-0 w-[260px] lg:w-auto min-w-0 bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-5 flex flex-col text-left",
    item.to && !ended && "cursor-pointer motion-safe:transition-shadow hover:shadow-[0px_0px_18px_0px_#00000014] focus-visible:outline-2 focus-visible:outline-brand",
  );

  if (!item.to || ended) return <div className={cls}>{body}</div>;
  if ("scroll" in item.to) {
    const id = item.to.scroll;
    return (
      <button type="button" className={cls}
        onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
        {body}
      </button>
    );
  }
  if ("tab" in item.to) {
    const tab = item.to.tab;
    return <button type="button" className={cls} onClick={() => onPick(tab)}>{body}</button>;
  }
  return <Link href={item.to.href} className={cls}>{body}</Link>;
}
