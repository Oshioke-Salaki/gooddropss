"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { m, useReducedMotion } from "framer-motion";
import { ArrowRight, ChevronRight, Coins, Flame, RotateCw, ShieldCheck, Trophy } from "lucide-react";
import { useIdentityStatus } from "@/hooks/useIdentityStatus";
import { verificationCopy, verificationDate } from "@/lib/verificationCopy";
import { pickNextBadge, nextStreakGoal, count } from "@/lib/progress";
import { formatG$ } from "@/lib/utils";
import { badgeArt } from "./badgeArt";
import type { HunterProfileData, WallBadge } from "./useHunterProfile";
import type { HunterStreak } from "@/types";

// "Your progress": verification, streak, this race and what you've found, at a
// glance, then the badge you're closest to. Each tile owns its loading, empty
// and error look, so one slow source never blanks the others.

type Race = { phase: "upcoming" | "live" | "ended"; rank: number | null; score: number };

/** Your standing in the current race (compact answer from the leaderboard). */
function useMyRace(address: string) {
  const [race, setRace] = useState<Race | null | "error">(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setRace(null);
    fetch(`/api/comp/leaderboard?address=${address.toLowerCase()}&me=1`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (live) setRace({ phase: d.phase ?? "upcoming", rank: d.rank ?? null, score: Number(d.score ?? 0) }); })
      .catch(() => { if (live) setRace("error"); });
    return () => { live = false; };
  }, [address, attempt]);
  return { race, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

const TONE = {
  ok:      "bg-[#E7F7EF] text-[#13995E]",
  warn:    "bg-streak-bg text-streak",
  danger:  "bg-[#FFF1F1] text-danger",
  neutral: "bg-brand-soft text-brand",
} as const;

export function ProgressPanel({
  address, data, badges, streak, failed, onRetry, onOpenBadge,
}: {
  address: string;
  data: HunterProfileData | null;
  badges: WallBadge[] | null;
  /** undefined while loading, null when unknown. */
  streak: HunterStreak | null | undefined;
  /** The profile stats failed to load. */
  failed: boolean;
  onRetry: () => void;
  onOpenBadge: (b: WallBadge) => void;
}) {
  const reduce = useReducedMotion();
  const id = useIdentityStatus();
  const { race, retry: retryRace } = useMyRace(address);
  const next = badges ? pickNextBadge(badges) : null;
  const allEarned = !!badges && badges.length > 0 && badges.every((b) => b.earned);

  const enter = (i: number) => reduce ? {} : {
    initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 },
    transition: { delay: 0.05 * i, duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
  };

  // ── Verification ──────────────────────────────────────────────────────────
  const vCopy = !id.isLoading && !id.checkFailed ? verificationCopy(id.status) : null;
  const vTone = !vCopy ? "neutral" : vCopy.tone === "ok" ? "ok" : vCopy.tone === "warn" ? "warn" : vCopy.tone === "danger" ? "danger" : "neutral";
  const vValue = id.isLoading ? null
    : id.checkFailed ? "Couldn't check"
    : id.status.state === "verified" ? "Verified"
    : id.status.state === "blacklisted" ? "Paused"
    : id.status.state === "lapsed" ? "Ended" : "Not yet";
  const vSub = id.isLoading ? null
    : id.checkFailed ? "Tap to try again"
    : id.status.state === "verified" && id.status.verifiedUntil ? `until ${verificationDate(id.status.verifiedUntil)}`
    : vCopy?.cta ? `${vCopy.cta} to claim` : vCopy?.body ?? "";
  const vAction = id.checkFailed ? () => void id.refresh()
    : vCopy?.cta ? () => window.dispatchEvent(new CustomEvent("gd:openVerify")) : undefined;

  // ── Streak ────────────────────────────────────────────────────────────────
  const goal = streak ? nextStreakGoal(streak.best) : null;
  const cur = streak?.current ?? 0;

  // ── Found ─────────────────────────────────────────────────────────────────
  const found = data ? BigInt(data.totalClaimedWei || "0") : 0n;

  return (
    <section aria-labelledby="progress-h" className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="progress-h" className="text-xl/none text-heading">Your progress</h2>
        <Link href="/competition" className="inline-flex items-center gap-1 text-sm/none text-brand hover:underline underline-offset-4">
          Competition <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {/* Verification */}
        <m.div {...enter(0)}>
          <Tile
            icon={<ShieldCheck className="w-[18px] h-[18px]" strokeWidth={2} />}
            tone={id.checkFailed ? "danger" : vTone}
            label="Verification"
            value={vValue}
            sub={vSub}
            onClick={vAction}
            actionHint={vAction ? (id.checkFailed ? "Retry" : vCopy?.cta ?? undefined) : undefined}
          />
        </m.div>

        {/* Streak */}
        <m.div {...enter(1)}>
          <Tile
            icon={<Flame className="w-[18px] h-[18px]" strokeWidth={2} />}
            tone={cur > 0 ? "warn" : "neutral"}
            label="Streak"
            value={streak === undefined ? null : `${cur} ${cur === 1 ? "day" : "days"}`}
            sub={streak === undefined ? null
              : cur === 0 ? "Find a drop today to start one"
              : goal ? `Best ${streak?.best ?? cur} · next goal ${goal}` : `Best ${streak?.best ?? cur}`}
            meter={streak && goal && cur > 0 ? Math.min(1, cur / goal) : undefined}
          />
        </m.div>

        {/* This race */}
        <m.div {...enter(2)}>
          {race === "error" ? (
            <Tile icon={<Trophy className="w-[18px] h-[18px]" strokeWidth={2} />} tone="danger" label="This race"
              value="Couldn't load" sub="Tap to try again" onClick={retryRace} actionHint="Retry" />
          ) : (
            <Tile
              icon={<Trophy className="w-[18px] h-[18px]" strokeWidth={2} />}
              tone={race?.rank ? "ok" : "neutral"}
              label={race && race.phase === "ended" ? "Last race" : "This race"}
              value={race === null ? null
                : race.rank ? `#${race.rank}`
                : race.phase === "upcoming" ? "Starts soon"
                : race.phase === "live" ? "Not ranked" : "No race on"}
              sub={race === null ? null
                : race.rank ? `${count(Math.round(race.score))} points`
                : race.phase === "live" ? "Find or hide a drop to join" : "See what's next"}
              href="/competition"
            />
          )}
        </m.div>

        {/* Found */}
        <m.div {...enter(3)}>
          {failed ? (
            <Tile icon={<Coins className="w-[18px] h-[18px]" strokeWidth={2} />} tone="danger" label="Found"
              value="Couldn't load" sub="Tap to try again" onClick={onRetry} actionHint="Retry" />
          ) : (
            <Tile
              icon={<Coins className="w-[18px] h-[18px]" strokeWidth={2} />}
              tone={found > 0n ? "ok" : "neutral"}
              label="Found"
              value={data ? `${formatG$(found)} G$` : null}
              sub={data ? (data.claims ? `${count(data.claims)} ${data.claims === 1 ? "drop" : "drops"}` : "Your first find is out there") : null}
            />
          )}
        </m.div>
      </div>

      {/* Next badge */}
      <m.div {...enter(4)} className="mt-3">
        {badges === null ? (
          <div className="h-[76px] rounded-2xl bg-surface animate-pulse" />
        ) : next ? (
          <NextBadge badge={next} onOpen={() => onOpenBadge(next)} />
        ) : allEarned ? (
          <p className="rounded-2xl bg-surface px-4 py-4 text-sm/[140%] text-heading">
            Every badge earned. That&apos;s rare: you&apos;re one of the best hunters out there.
          </p>
        ) : null}
      </m.div>
    </section>
  );
}

function Tile({
  icon, tone, label, value, sub, meter, onClick, href, actionHint,
}: {
  icon: React.ReactNode;
  tone: keyof typeof TONE;
  label: string;
  /** null while loading. */
  value: string | null;
  sub: string | null;
  meter?: number;
  onClick?: () => void;
  href?: string;
  actionHint?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className={`w-8 h-8 rounded-full grid place-items-center ${TONE[tone]}`}>{icon}</span>
        {(onClick || href) && (
          <span className="inline-flex items-center gap-0.5 text-[12px]/none text-nav-muted">
            {actionHint}{!actionHint && <ChevronRight className="w-4 h-4" />}
            {actionHint && (actionHint === "Retry" ? <RotateCw className="w-3 h-3 ml-0.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
          </span>
        )}
      </div>
      <p className="mt-3 text-[12px]/none text-nav-muted">{label}</p>
      {value === null ? (
        <>
          <span className="mt-2 block h-5 w-20 rounded-md bg-white/80 animate-pulse" />
          <span className="mt-2 block h-3 w-24 rounded bg-white/80 animate-pulse" />
        </>
      ) : (
        <>
          {/* Numbers in the display face the app uses for amounts; words stay plain. */}
          <p className={`mt-1.5 text-heading truncate ${/^[#\d]/.test(value) ? "font-anta text-[22px]/tight" : "text-lg/tight"}`}>{value}</p>
          <p className="mt-1 text-[12px]/[140%] text-nav-muted line-clamp-2 min-h-[2lh]">{sub}</p>
        </>
      )}
      {meter !== undefined && value !== null && (
        <div className="mt-2 h-1.5 rounded-full bg-white overflow-hidden" aria-hidden>
          <m.div initial={{ width: 0 }} animate={{ width: `${Math.max(4, meter * 100)}%` }}
            transition={{ type: "spring", stiffness: 90, damping: 20, delay: 0.2 }}
            className="h-full rounded-full bg-streak" />
        </div>
      )}
    </>
  );
  const cls = "block h-full rounded-2xl bg-surface p-3.5 sm:p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand";
  const press = "cursor-pointer motion-safe:transition-[transform,background-color] motion-safe:duration-150 hover:bg-nav-controls motion-safe:active:scale-[0.98]";
  if (href) return <Link href={href} className={`${cls} ${press}`}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={`${cls} ${press} w-full`}>{body}</button>;
  return <div className={cls}>{body}</div>;
}

function NextBadge({ badge, onOpen }: { badge: WallBadge; onOpen: () => void }) {
  const p = badge.progress!;
  const pct = Math.max(3, Math.min(100, (p.have / p.need) * 100));
  const art = badgeArt(badge.id);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-2xl bg-surface p-3.5 sm:p-4 flex items-center gap-3.5 text-left cursor-pointer outline-none
        motion-safe:transition-[transform,background-color] hover:bg-nav-controls motion-safe:active:scale-[0.99]
        focus-visible:ring-2 focus-visible:ring-brand"
    >
      <m.span
        className="shrink-0 w-12 h-12 grid place-items-center"
        animate={{ y: [0, -2, 0] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      >
        {art
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={art} alt="" className="w-12 h-12 object-contain grayscale-[35%] opacity-90" draggable={false} />
          : <span className="w-12 h-12 rounded-full bg-white" />}
      </m.span>
      <span className="flex-1 min-w-0">
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-[12px]/none text-nav-muted">Next badge</span>
          <span className="text-[12px]/none text-heading tabular-nums">{count(p.have)} of {count(p.need)}</span>
        </span>
        <span className="mt-1.5 block text-[15px]/tight text-heading truncate">{badge.name}</span>
        <span className="mt-0.5 block text-[12px]/[140%] text-nav-muted truncate">{badge.description}</span>
        <span className="mt-2 block h-1.5 rounded-full bg-white overflow-hidden" aria-hidden>
          <m.span
            className="block h-full rounded-full bg-brand"
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ type: "spring", stiffness: 80, damping: 18, delay: 0.25 }}
          />
        </span>
      </span>
    </button>
  );
}
