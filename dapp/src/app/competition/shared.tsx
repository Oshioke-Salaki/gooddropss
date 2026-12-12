"use client";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight, Check, ChevronDown, ChevronUp, Copy, Lock, RefreshCw, Search, ShieldCheck, Timer, Users, X,
} from "lucide-react";
import { useVerification } from "@/hooks/useVerification";
import { VerificationModal } from "@/components/VerificationModal";
import clsx from "clsx";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import { ordinal } from "@/app/leaderboard/components/RankBadge";
import { track } from "@/lib/analytics";
import { normalizeQuery, searchBoard } from "./boardSearch";

// Shared presentation helpers for the two competition boards (points + referrals).
export const fmtG = (wei: string) => Math.round(Number(wei) / 1e18).toLocaleString();
export const fmtScore = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const nameOrShort = (u: string | null, root: string) => (u ? `@${u}` : shortAddr(root));
const pad = (n: number) => String(n).padStart(2, "0");

export type Phase = "upcoming" | "live" | "ended";

export function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

// ── Page chrome ───────────────────────────────────────────────────────────────

/** Live / starts soon / ended — sits beside the page title. `label` overrides the words (e.g. the break between races). */
export function PhasePill({ phase, loading, label }: { phase: Phase; loading: boolean; label?: string | null }) {
  if (loading) return <Skeleton className="h-9 w-24" />;
  const copy = label || (phase === "live" ? "Live now" : phase === "upcoming" ? "Starting soon" : "Ended");
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-2 h-9 px-4 rounded-full text-sm/none whitespace-nowrap",
        phase === "live" ? "bg-brand-soft text-brand" : "bg-white text-nav-muted",
      )}
    >
      {phase === "live" && (
        <Timer aria-hidden className="w-4 h-4" strokeWidth={2} />
      )}
      {copy}
    </span>
  );
}

/** Kept for the admin tooling that still reads it; the boards use RankBadge now. */
export const rankBg = (rank: number) =>
  rank === 1 ? "bg-[#FFD700] text-heading"
  : rank === 2 ? "bg-[#C0C0C0] text-heading"
  : rank === 3 ? "bg-[#CD7F32] text-white"
  : "bg-surface text-nav-muted";

// ── Overview card pieces ──────────────────────────────────────────────────────

export function HowStep({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="shrink-0 w-7 h-7 rounded-full bg-surface font-anta text-xs text-heading flex items-center justify-center">
        {n}
      </span>
      <span className="text-sm/[150%] text-nav-muted pt-1 [&_b]:font-normal [&_b]:text-heading">{children}</span>
    </li>
  );
}

/** Collapsible "How to play" — keeps the overview card short by default. */
export function HowToPlay({
  title, open, onToggle, children,
}: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className="border-t border-line -mx-6 px-6 pt-5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 text-left cursor-pointer group"
      >
        <span className="text-lg/none text-heading">{title}</span>
        <span className="w-9 h-9 rounded-full bg-surface flex items-center justify-center text-heading shrink-0
          motion-safe:transition-colors group-hover:bg-nav-controls">
          {open ? <ChevronUp className="w-[18px] h-[18px]" strokeWidth={2} /> : <ChevronDown className="w-[18px] h-[18px]" strokeWidth={2} />}
        </span>
      </button>
      {open && <div className="pt-5 flex flex-col gap-y-5">{children}</div>}
    </div>
  );
}

function CountBox({ value, unit }: { value: number; unit: string }) {
  return (
    <div className="flex-1 min-w-0 bg-surface rounded-2xl py-3 flex flex-col items-center gap-y-2">
      <span className="font-anta text-2xl/none text-heading tabular-nums">{pad(value)}</span>
      <span className="text-xs/none text-nav-muted">{unit}</span>
    </div>
  );
}

// Countdown to start (before it opens) or to the finish line (while live).
export function Countdown({ phase, target, now, label, endedTitle }: {
  phase: Phase; target: number; now: number;
  /** Replaces "Starts in" / "Ends in" / "Competition ended". */
  label?: string;
  /** Replaces "Final standings are in" once it has ended. */
  endedTitle?: string;
}) {
  const remaining = Math.max(0, target - now);
  const days = Math.floor(remaining / 86400), hours = Math.floor((remaining % 86400) / 3600);
  const mins = Math.floor((remaining % 3600) / 60), secs = remaining % 60;
  return (
    <div>
      <p className="text-sm/none text-nav-muted mb-3">
        {label ?? (phase === "upcoming" ? "Starts in" : phase === "live" ? "Ends in" : "Competition ended")}
      </p>
      {phase !== "ended" ? (
        <div className="flex gap-2 lg:gap-3">
          <CountBox value={days} unit="days" /><CountBox value={hours} unit="hrs" />
          <CountBox value={mins} unit="min" /><CountBox value={secs} unit="sec" />
        </div>
      ) : (
        <p className="text-lg/none text-heading">{endedTitle ?? "Final standings are in"}</p>
      )}
    </div>
  );
}

/** Live-stat tile: value on top, label under. Four of them share one row. */
export function StatCard({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    // Stacked on phones (two tiles share 330px, so "406,687" needs the width),
    // icon-beside-text once there's room.
    <div className="bg-surface rounded-2xl px-4 py-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center min-w-0">
      <span className="w-10 h-10 rounded-full bg-white flex items-center justify-center text-heading shrink-0">{icon}</span>
      <div className="flex flex-col gap-y-1.5 min-w-0">
        <span className="text-lg/none text-heading tabular-nums truncate">{value}</span>
        <span className="text-sm/none text-nav-muted truncate">{label}</span>
      </div>
    </div>
  );
}

/** Small stat chip for a person's own line: "313.5 pts", "27 reached". */
export function Chip({ icon, children, tone = "line" }: {
  icon?: React.ReactNode; children: React.ReactNode; tone?: "line" | "brand" | "surface" | "streak";
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-2 rounded-full px-3.5 py-2.5 text-sm/none whitespace-nowrap",
        tone === "brand" && "bg-brand-soft text-brand",
        tone === "surface" && "bg-surface text-heading",
        tone === "streak" && "bg-streak-bg text-heading",
        tone === "line" && "border border-line bg-white text-heading",
      )}
    >
      {icon && <span className="shrink-0 [&_svg]:w-[18px] [&_svg]:h-[18px]">{icon}</span>}
      {children}
    </span>
  );
}

// Your personal invite link + copy button — identical on both boards.
export function InviteLink({ myLink }: { myLink: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    if (!myLink) return;
    navigator.clipboard?.writeText(myLink).then(() => {
      track("invite_link_copied");
      setCopied(true); setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  }
  const label = myLink.replace(/^https?:\/\//, "");
  return (
    <div className="flex flex-col sm:flex-row gap-3">
      <div
        className="w-full sm:flex-1 min-w-0 h-11 rounded-full border border-line px-5 flex items-center text-sm/none text-nav-muted"
        title={myLink}
      >
        <span className="truncate">{label}</span>
      </div>
      <button
        type="button"
        onClick={copy}
        className="h-11 px-6 rounded-full text-sm/none text-heading flex items-center justify-center gap-2 shrink-0
          cursor-pointer border border-transparent motion-safe:transition-opacity hover:opacity-80 whitespace-nowrap"
        style={{
          background: "linear-gradient(#fff, #fff) padding-box, linear-gradient(90deg, #F5C79B, #EEADF5) border-box",
        }}
      >
        {copied ? <Check className="w-[18px] h-[18px] text-brand" /> : <Copy className="w-[18px] h-[18px]" strokeWidth={1.75} />}
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}

/** Signed-out version of the "you" card. */
export function SignInCard({ body, onSignIn }: { body: string; onSignIn?: () => void }) {
  return (
    <div className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 flex flex-col sm:flex-row sm:items-center gap-4">
      <p className="flex-1 text-sm/[140%] text-nav-muted">{body}</p>
      {onSignIn && (
        <button
          type="button"
          onClick={onSignIn}
          className="h-11 px-5 rounded-full bg-brand text-white text-sm/none cursor-pointer whitespace-nowrap shrink-0
            motion-safe:transition-colors hover:bg-brand/90"
        >
          Sign in
        </button>
      )}
    </div>
  );
}

// Your standing in the OTHER competition. Uses each board's `?me=1` mode, which
// returns just your rank instead of the whole leaderboard — a few hundred bytes,
// CDN-cached, fetched once after mount and only when signed in.
export interface Standing { rank: number | null; count: number; earnedWei: string; score: number }
export function useOtherStanding(endpoint: string, address?: string) {
  const [s, setS] = useState<Standing | null>(null);
  useEffect(() => {
    if (!address) { setS(null); return; }
    let alive = true;
    fetch(`${endpoint}?me=1&address=${address}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive || !d?.ok) return;
        setS({ rank: d.rank ?? null, count: d.count ?? 0, earnedWei: d.earnedWei ?? "0", score: d.score ?? 0 });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [endpoint, address]);
  return s;
}

// "You're also #N in the other competition" nudge, so nobody misses the second pot.
export function CrossLink({ label, standing, detail, onSwitch, icon }: {
  label: string; standing: Standing | null; detail: string; onSwitch: () => void; icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSwitch}
      className="w-full flex items-center gap-3 border border-line rounded-full p-2 pr-4 bg-white text-left cursor-pointer
        motion-safe:transition-colors hover:bg-surface/60"
    >
      <span className="w-11.5 h-11.5 rounded-full bg-surface flex items-center justify-center text-heading shrink-0">
        {icon ?? <Users className="w-5 h-5" strokeWidth={1.75} />}
      </span>
      <span className="flex-1 min-w-0 flex flex-col gap-y-1.5">
        <span className="text-base/none text-heading truncate">
          {standing?.rank ? `You're ${ordinal(standing.rank)} in ${label.toLowerCase()}` : label}
        </span>
        <span className="text-sm/none text-nav-muted truncate">{detail}</span>
      </span>
      <ArrowRight className="w-5 h-5 text-heading shrink-0" strokeWidth={1.75} />
    </button>
  );
}

// Shared polling: refresh every 60s while the contest is still relevant and the
// tab is on screen (a background tab costs nothing), and at once when it comes back.
export function usePoll(load: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [active, load]);
}

// ── Board pieces ──────────────────────────────────────────────────────────────

/** Board card header: title + stat chips + refresh. */
export function BoardHeader({
  title, count, countLabel, refreshing, onRefresh, loading, stale,
}: {
  title: string; count: number; countLabel: string; refreshing: boolean; onRefresh: () => void; loading: boolean;
  /** The last refresh failed: the board shown is the last one that loaded. */
  stale?: boolean;
}) {
  return (
    <>
    <div className="p-6 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <h2 className="text-xl/none text-heading">{title}</h2>
        {loading ? (
          <Skeleton className="h-9 w-24" />
        ) : (
          <span className="hidden sm:inline-flex items-center gap-2 bg-surface rounded-full px-4 py-2.5 text-sm/none whitespace-nowrap">
            <span className="text-heading">{count.toLocaleString("en-US")}</span>
            <span className="text-nav-muted">{countLabel}</span>
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        aria-label="Refresh leaderboard"
        title="Refresh"
        className="w-10 h-10 rounded-full bg-surface text-heading flex items-center justify-center shrink-0 cursor-pointer
          motion-safe:transition-colors hover:bg-nav-controls disabled:cursor-wait"
      >
        <RefreshCw className={clsx("w-[18px] h-[18px]", refreshing && "animate-spin")} strokeWidth={2} />
      </button>
    </div>
    {stale && !refreshing && (
      <p role="status" className="-mt-3 mb-3 mx-6 px-4 py-3 rounded-2xl bg-surface text-sm/[140%] text-nav-muted">
        Couldn&apos;t update just now, so this is the last board we loaded.{" "}
        <button type="button" onClick={onRefresh} className="text-brand cursor-pointer">Try again</button>
      </p>
    )}
    </>
  );
}

/**
 * For a signed-in player who isn't verified yet: nothing they do scores until
 * they are, so say that plainly and let them verify right here. Shown only when
 * we know they aren't (not while checking, not when the check itself failed).
 */
export function VerifyToScore({ body }: { body: string }) {
  const v = useVerification();
  if (v.status !== "not_verified") return null;
  return (
    <section className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 flex flex-col gap-y-4">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-full bg-brand-soft text-brand flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5" strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg/[130%] text-heading">Verify to start scoring</h2>
          <p className="mt-1.5 text-sm/[150%] text-nav-muted">{body}</p>
        </div>
      </div>
      <button type="button" onClick={() => v.setIsVerifying(true)}
        className="h-12 w-full sm:w-fit px-6 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2 cursor-pointer motion-safe:transition-colors hover:bg-brand/90">
        <ShieldCheck className="w-5 h-5" strokeWidth={2} /> Verify now
      </button>
      <VerificationModal isOpen={v.isVerifying} onClose={() => v.setIsVerifying(false)} fvLink={v.fvLink} status={v.status} onRefresh={v.refresh} linkedRoot={v.linkedRoot} />
    </section>
  );
}

export function BoardEmpty({ title, body }: { title: string; body: string }) {
  return (
    <div className="border-t border-line px-6 py-20 text-center">
      <span className="w-14 h-14 rounded-full bg-surface flex items-center justify-center text-nav-muted mx-auto mb-4">
        <Users className="w-6 h-6" strokeWidth={1.5} />
      </span>
      <p className="text-lg/none text-heading mb-3">{title}</p>
      <p className="text-sm/[140%] text-nav-muted max-w-xs mx-auto">{body}</p>
    </div>
  );
}

export interface BoardEntry {
  root: string;
  username: string | null;
  rank: number;
  /** One line under the name: "27 reached · 27 claimed". */
  sub: string;
  value: string;
  unit: string;
  /** Small tags beside the name (referrals, locked, …). */
  tags?: React.ReactNode;
}

/** Gold, silver, bronze: the rank badge on each podium avatar. */
const PODIUM_TONES = ["bg-[#F5B83D] text-white", "bg-[#AEB6C2] text-white", "bg-[#C8834F] text-white"];
/** Rows shown at first (the podium counts as three), and how many each "Show more" adds. */
const FIRST = 10;
const STEP = 20;

// ── Podium ────────────────────────────────────────────────────────────────────

/**
 * The top three as cards, at every width: second, first, third, with first
 * raised and filled. Tapping one opens their details under the podium.
 */
function Podium({ entries, meRoot, open, onOpen }: {
  entries: BoardEntry[]; meRoot: string | null; open: string | null; onOpen: (root: string) => void;
}) {
  const order = [entries[1], entries[0], entries[2]];
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3 items-end px-4 lg:px-6 pt-2">
      {order.map((e) => {
        const first = e.rank === 1;
        const selected = open === e.root;
        return (
          <button
            key={e.root}
            type="button"
            onClick={() => onOpen(e.root)}
            aria-expanded={selected}
            aria-label={`${ordinal(e.rank)}: ${nameOrShort(e.username, e.root)}, ${e.value} ${e.unit}`}
            className={clsx(
              "relative min-w-0 rounded-2xl sm:rounded-3xl flex flex-col items-center text-center cursor-pointer",
              "px-2 sm:px-3 motion-safe:transition-[transform,box-shadow] motion-safe:duration-200 hover:-translate-y-0.5",
              first ? "bg-brand text-white pt-5 pb-4 sm:pt-6 sm:pb-5" : "bg-surface text-heading pt-4 pb-3.5 sm:pt-5 sm:pb-4",
              selected && (first ? "ring-2 ring-offset-2 ring-brand" : "ring-2 ring-brand"),
            )}
          >
            <span className="relative">
              <ProfileAvatar address={e.root} size={first ? 60 : 48} ringColor="transparent" />
              <span aria-hidden className={clsx(
                "absolute -bottom-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center font-anta text-xs/none",
                "ring-[3px]", first ? "ring-brand" : "ring-surface", PODIUM_TONES[e.rank - 1],
              )}>
                {e.rank}
              </span>
            </span>
            <span className={clsx("mt-3.5 w-full truncate text-sm/none sm:text-base/none", first ? "text-white" : "text-heading")}>
              {meRoot === e.root ? "You" : nameOrShort(e.username, e.root)}
            </span>
            <span className={clsx("mt-2 w-full truncate tabular-nums text-sm/none", first ? "text-white" : "text-heading")}>
              {e.value} <span className={first ? "text-white/70" : "text-nav-muted"}>{e.unit}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function PodiumSkeleton() {
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3 items-end px-4 lg:px-6 pt-2">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className={clsx("!rounded-2xl sm:!rounded-3xl", i === 1 ? "h-[150px] sm:h-[160px]" : "h-[128px] sm:h-[136px]")} />
      ))}
    </div>
  );
}

// ── Rows ──────────────────────────────────────────────────────────────────────

/** One compact row: rank, avatar, name over a single detail line, value, chevron. */
function Row({ e, isMe, open, onToggle, details, pinned = false }: {
  e: BoardEntry; isMe: boolean; open: boolean; onToggle: () => void; details: React.ReactNode; pinned?: boolean;
}) {
  return (
    <div className={clsx(
      "border-t border-line first:border-t-0",
      isMe && "bg-brand-soft",
      pinned && "sticky bottom-0 z-10 shadow-[0_-8px_24px_-12px_#00000026]",
    )}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onToggle(); } }}
        className={clsx("flex items-center gap-3 px-4 lg:px-6 h-16 cursor-pointer motion-safe:transition-colors",
          !isMe && "hover:bg-surface/70")}
      >
        <span className={clsx("w-7 shrink-0 text-center font-anta text-sm/none tabular-nums",
          isMe ? "text-brand" : "text-nav-muted")}>
          {e.rank}
        </span>
        <ProfileAvatar address={e.root} size={36} ringColor="transparent" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={`/hunter/${e.root}`}
              onClick={(ev) => ev.stopPropagation()}
              className="text-[15px]/none text-heading truncate underline-offset-4 decoration-line hover:underline hover:decoration-heading"
            >
              {nameOrShort(e.username, e.root)}
            </Link>
            {isMe && <span className="shrink-0 rounded-full bg-brand text-white px-2 py-1 text-[11px]/none">You</span>}
            {e.tags}
          </div>
          <p className="mt-1.5 text-xs/none text-nav-muted truncate">{e.sub}</p>
        </div>
        <p className="shrink-0 text-right tabular-nums whitespace-nowrap">
          <span className="text-[15px]/none text-heading">{e.value}</span>
          <span className="text-xs/none text-nav-muted"> {e.unit}</span>
        </p>
        <ChevronDown aria-hidden strokeWidth={2}
          className={clsx("w-4 h-4 shrink-0 text-nav-muted motion-safe:transition-transform", open && "rotate-180")} />
      </div>
      {open && (
        <div className="px-4 lg:px-6 pb-5 pt-1 flex flex-col gap-y-4 lg:pl-[88px]">
          <ProfileButton root={e.root} name={nameOrShort(e.username, e.root)} className="self-start" />
          {details}
        </div>
      )}
    </div>
  );
}

function RowSkeleton() {
  return (
    <div className="border-t border-line first:border-t-0 flex items-center gap-3 px-4 lg:px-6 h-16">
      <Skeleton className="w-6 h-3.5" />
      <Skeleton className="w-9 h-9 rounded-full" />
      <div className="flex-1 flex flex-col gap-y-2"><Skeleton className="h-3.5 w-28" /><Skeleton className="h-3 w-40 max-w-full" /></div>
      <Skeleton className="h-3.5 w-14" />
    </div>
  );
}

export function BoardListSkeleton() {
  return (
    <>
      <PodiumSkeleton />
      <div className="mt-4 border-t border-line">{Array.from({ length: 7 }, (_, i) => <RowSkeleton key={i} />)}</div>
    </>
  );
}

/** The small search field above a board: find a player by username or address. */
function BoardSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="px-4 lg:px-6 pb-4">
      <label htmlFor={id} className="sr-only">Search players by username</label>
      <div className="relative">
        <Search aria-hidden strokeWidth={2}
          className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-nav-muted pointer-events-none" />
        <input
          ref={input}
          id={id}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          placeholder="Search players"
          value={value}
          onChange={(ev) => onChange(ev.target.value)}
          onKeyDown={(ev) => { if (ev.key === "Escape" && value) { ev.preventDefault(); onChange(""); } }}
          className="w-full h-11 rounded-full bg-surface pl-11 pr-11 text-base/none sm:text-sm/none text-heading
            placeholder:text-nav-muted outline-none border border-transparent motion-safe:transition-colors
            focus:border-brand focus:bg-card [&::-webkit-search-cancel-button]:appearance-none"
        />
        {value && (
          <button
            type="button"
            onClick={() => { onChange(""); input.current?.focus(); }}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center
              text-nav-muted cursor-pointer motion-safe:transition-colors hover:text-heading hover:bg-nav-controls"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The whole board body: podium, the first rows, "Show more" in steps, and
 * your own row kept in view. Long boards stay short by default (top ten), and
 * nobody has to scroll a hundred rows to find themselves: when you're further
 * down, your row sits under the list and stays pinned to the bottom of the
 * screen while the board is on it.
 */
export function BoardList({ entries, meRoot, details, anchorId }: {
  entries: BoardEntry[];
  meRoot: string | null;
  details: (root: string) => React.ReactNode;
  /** Scrolled back into view when the list collapses. */
  anchorId: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  // Search: typing filters the whole board (podium included) to matching rows,
  // each keeping its real rank. Deferred so typing stays smooth on long boards.
  const [query, setQuery] = useState("");
  const q = normalizeQuery(useDeferredValue(query));
  const results = useMemo(() => (q ? searchBoard(entries, q) : null), [entries, q]);
  // How many matches to show; starts over whenever the search changes.
  const [more, setMore] = useState<{ q: string; n: number }>({ q: "", n: STEP });
  const resultLimit = more.q === q ? more.n : STEP;
  const hasPodium = entries.length >= 3;
  const podium = hasPodium ? entries.slice(0, 3) : [];
  const rest = hasPodium ? entries.slice(3) : entries;
  const first = hasPodium ? FIRST - 3 : FIRST;
  const [shown, setShown] = useState(first);

  const visible = rest.slice(0, shown);
  const meIndex = meRoot ? rest.findIndex((e) => e.root === meRoot) : -1;
  const meBelow = meIndex >= shown ? rest[meIndex] : null;
  const toggle = (root: string) => setOpen((o) => (o === root ? null : root));
  const podiumOpen = podium.find((e) => e.root === open) ?? null;
  const total = entries.length;
  const showing = Math.min(total, podium.length + shown);

  const collapse = () => {
    setShown(first);
    document.getElementById(anchorId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const searchable = total > FIRST;

  if (results) {
    const shownResults = results.slice(0, resultLimit);
    return (
      <>
        <BoardSearch value={query} onChange={setQuery} />
        <p role="status" className="sr-only">
          {results.length === 0 ? "No players found" : `${results.length} ${results.length === 1 ? "player" : "players"} found`}
        </p>
        {results.length === 0 ? (
          <div className="border-t border-line px-6 py-12 text-center">
            <p className="text-[15px]/none text-heading mb-2">No players found</p>
            <p className="text-sm/[140%] text-nav-muted mb-5">Nobody on this board has a name matching &ldquo;{query.trim()}&rdquo;.</p>
            <button type="button" onClick={() => setQuery("")}
              className="h-10 px-5 rounded-full bg-surface text-sm/none text-heading cursor-pointer motion-safe:transition-colors hover:bg-nav-controls">
              Clear search
            </button>
          </div>
        ) : (
          <>
            <div className="border-t border-line">
              {shownResults.map((e) => (
                <Row key={e.root} e={e} isMe={e.root === meRoot} open={open === e.root} onToggle={() => toggle(e.root)} details={details(e.root)} />
              ))}
            </div>
            <div className="border-t border-line px-4 lg:px-6 py-4 flex items-center justify-between gap-3">
              <span className="text-sm/none text-nav-muted">
                <span className="text-heading tabular-nums">{results.length.toLocaleString("en-US")}</span> {results.length === 1 ? "player" : "players"} found
              </span>
              {results.length > resultLimit && (
                <button type="button" onClick={() => setMore({ q, n: resultLimit + STEP })}
                  className="h-10 px-5 rounded-full bg-surface text-sm/none text-heading cursor-pointer motion-safe:transition-colors hover:bg-nav-controls">
                  Show {Math.min(STEP, results.length - resultLimit)} more
                </button>
              )}
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <>
      {searchable && <BoardSearch value={query} onChange={setQuery} />}
      {hasPodium && <Podium entries={podium} meRoot={meRoot} open={open} onOpen={toggle} />}
      {podiumOpen && (
        <div className="mx-4 lg:mx-6 mt-3 rounded-2xl bg-surface p-4 flex flex-col gap-y-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link href={`/hunter/${podiumOpen.root}`} className="group flex items-center gap-3 min-w-0 flex-1">
              <ProfileAvatar address={podiumOpen.root} size={36} ringColor="transparent" />
              <span className="min-w-0">
                <span className="block text-[15px]/none text-heading truncate underline-offset-4 decoration-line group-hover:underline group-hover:decoration-heading">
                  {nameOrShort(podiumOpen.username, podiumOpen.root)}
                </span>
                <span className="mt-1.5 block text-xs/none text-nav-muted truncate">
                  {ordinal(podiumOpen.rank)} · {podiumOpen.sub}
                </span>
              </span>
            </Link>
            <ProfileButton root={podiumOpen.root} name={nameOrShort(podiumOpen.username, podiumOpen.root)} />
          </div>
          {details(podiumOpen.root)}
        </div>
      )}

      {rest.length > 0 && (
        <div className={clsx(hasPodium && "mt-4", "border-t border-line")}>
          {visible.map((e) => (
            <Row key={e.root} e={e} isMe={e.root === meRoot} open={open === e.root} onToggle={() => toggle(e.root)} details={details(e.root)} />
          ))}
          {meBelow && (
            <>
              <div aria-hidden className="border-t border-line h-6 flex items-center justify-center gap-1">
                {[0, 1, 2].map((i) => <span key={i} className="w-1 h-1 rounded-full bg-nav-muted/40" />)}
              </div>
              <Row e={meBelow} isMe pinned open={open === meBelow.root} onToggle={() => toggle(meBelow.root)} details={details(meBelow.root)} />
            </>
          )}
        </div>
      )}

      {/* Footer: where you are in the list, and the controls. */}
      {total > FIRST && (
        <div className="border-t border-line px-4 lg:px-6 py-4 flex items-center justify-between gap-3">
          <span className="text-sm/none text-nav-muted">
            Top <span className="text-heading tabular-nums">{showing}</span> of <span className="tabular-nums">{total.toLocaleString("en-US")}</span>
          </span>
          <div className="flex items-center gap-2">
            {shown > first && (
              <button type="button" onClick={collapse}
                className="h-10 px-4 rounded-full text-sm/none text-nav-muted cursor-pointer motion-safe:transition-colors hover:text-heading hover:bg-surface">
                Show less
              </button>
            )}
            {shown < rest.length && (
              <button type="button" onClick={() => setShown((n) => n + STEP)}
                className="h-10 px-5 rounded-full bg-surface text-sm/none text-heading cursor-pointer motion-safe:transition-colors hover:bg-nav-controls">
                Show {Math.min(STEP, rest.length - shown)} more
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Desktop sidebar that stays in view while the board scrolls. A sidebar taller
 * than the screen scrolls with the page until its end is showing, then holds,
 * so nothing in it is ever out of reach.
 */
export function StickyAside({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(96);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const nav = 72 + 24;
    const place = () => setTop(Math.min(nav, window.innerHeight - el.offsetHeight - 24));
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); };
  }, []);
  return (
    <div ref={ref} className={clsx("lg:sticky", className)} style={{ top }}>
      {children}
    </div>
  );
}

/** The way through to someone's public profile from an opened board entry. */
function ProfileButton({ root, name, className }: { root: string; name: string; className?: string }) {
  return (
    <Link
      href={`/hunter/${root}`}
      aria-label={`View ${name}'s profile`}
      className={clsx(
        "inline-flex items-center gap-1.5 h-9 pl-4 pr-3 rounded-full shrink-0 border border-line bg-card",
        "text-sm/none text-heading motion-safe:transition-colors hover:border-brand hover:text-brand",
        className,
      )}
    >
      View profile <ArrowRight aria-hidden className="w-4 h-4" strokeWidth={2} />
    </Link>
  );
}

/** Small person pill inside an expanded row (a claimer, an invitee). */
export function PersonPill({ root, username, active, title, mark }: {
  root: string; username: string | null; active: boolean; title?: string; mark?: React.ReactNode;
}) {
  return (
    <Link
      href={`/hunter/${root}`}
      title={title}
      className={clsx(
        "inline-flex items-center gap-2 rounded-full pl-1 pr-3 py-1 text-sm/none motion-safe:transition-colors",
        active ? "bg-brand-soft text-brand hover:bg-brand-soft/70" : "bg-surface text-heading hover:bg-nav-controls",
      )}
    >
      <ProfileAvatar address={root} size={24} ringColor="transparent" />
      <span className="truncate max-w-32">{nameOrShort(username, root)}</span>
      {mark}
    </Link>
  );
}

export function LockedTag({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-1 text-xs/none text-nav-muted whitespace-nowrap shrink-0">
      <Lock className="w-3 h-3" strokeWidth={2} /> {n} to unlock
    </span>
  );
}
