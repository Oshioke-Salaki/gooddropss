"use client";
import { m } from "framer-motion";
import { ChevronRight, Trophy } from "lucide-react";
import { useMyRace } from "@/hooks/useMyRace";
import { useNextBadge } from "@/hooks/useNextBadge";
import { badgeArtOrTier } from "@/components/profile/badgeArt";
import { count } from "@/lib/progress";

/**
 * The wallet's slim "Your progress": the badge you're closest to (with how
 * far along you are) and your place in the race. Tapping opens the full panel
 * on your profile. Quietly absent when there's nothing to show (a failed
 * read here isn't worth an error in the wallet).
 */
export function WalletProgressRow({ address, onOpen }: { address: string; onOpen: () => void }) {
  const badge = useNextBadge(address);
  const { race } = useMyRace(address);

  if (badge === undefined) {
    return (
      <div className="flex items-center gap-3 py-3.5" aria-hidden>
        <span className="w-9 h-9 rounded-full bg-surface animate-pulse shrink-0" />
        <span className="flex-1 flex flex-col gap-2">
          <span className="h-3.5 w-36 rounded bg-surface animate-pulse" />
          <span className="h-1.5 w-full rounded-full bg-surface animate-pulse" />
        </span>
      </div>
    );
  }

  const rank = race && race !== "error" && race.rank ? race : null;
  const next = badge.next;
  if (!next && !badge.allEarned && !rank) return null;

  const p = next?.progress;
  const art = next ? badgeArtOrTier(next.id, next.tier) : null;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-3.5 text-left cursor-pointer outline-none group focus-visible:bg-surface"
    >
      {art
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={art} alt="" className="w-9 h-9 shrink-0 object-contain grayscale-[30%]" draggable={false} />
        : <span className="w-9 h-9 rounded-full bg-brand-soft text-brand grid place-items-center shrink-0"><Trophy className="w-[18px] h-[18px]" /></span>}

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-[15px]/[130%] text-heading truncate">
            {next ? <>Next: {next.name}</> : badge.allEarned ? "Every badge earned" : "Your progress"}
          </span>
          {p && <span className="shrink-0 text-xs/none text-nav-muted tabular-nums">{count(p.have)} of {count(p.need)}</span>}
        </span>
        {p ? (
          <span className="mt-1.5 block h-1.5 rounded-full bg-surface overflow-hidden" aria-hidden>
            <m.span
              className="block h-full rounded-full bg-brand"
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(3, Math.min(100, (p.have / p.need) * 100))}%` }}
              transition={{ type: "spring", stiffness: 90, damping: 20, delay: 0.15 }}
            />
          </span>
        ) : (
          <span className="block text-xs/[140%] text-nav-muted">Streaks, races and badges</span>
        )}
      </span>

      {rank && (
        <span
          aria-label={rank.phase === "ended" ? `Number ${rank.rank} in the last race` : `Number ${rank.rank} in the race`}
          className={`shrink-0 h-7 px-2.5 rounded-full text-xs/none inline-flex items-center gap-1 ${rank.phase === "ended" ? "bg-surface text-nav-muted" : "bg-brand-soft text-brand"}`}
        >
          <Trophy className="w-3 h-3" strokeWidth={2.25} />
          #{rank.rank}{rank.phase === "ended" && <span className="hidden sm:inline">&nbsp;last race</span>}
        </span>
      )}
      <ChevronRight className="w-4 h-4 text-nav-muted shrink-0 motion-safe:transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}
