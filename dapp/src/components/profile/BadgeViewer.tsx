"use client";
import { X } from "lucide-react";
import { Medal, Lock } from "lucide-react";
import { useRef } from "react";
import { m } from "framer-motion";
import { useEscapeLayer, useFocusReturn, useScrollLock } from "@/components/ui/layers";
import { BadgeFace, limitedLine, tierLabel, tierText } from "./BadgeGrid";
import { CATEGORY_LABEL } from "@/lib/badgeWall";
import type { WallBadge } from "./useHunterProfile";

/** "0.4%", "12%", "under 0.1%": small shares keep a decimal so rare reads as rare. */
export function sharePct(share: number): string {
  const p = share * 100;
  if (p > 0 && p < 0.1) return "under 0.1%";
  if (p < 10) return `${Math.round(p * 10) / 10}%`;
  return `${Math.round(p)}%`;
}

interface Props {
  badge: WallBadge;
  onClose: () => void;
}

/**
 * The single-badge view.
 *
 * Sits to the LEFT of the drawer on desktop and as a centred card on mobile,
 * because the drawer itself already owns the bottom of a phone screen. It's
 * rendered by the drawer host (not inside the drawer's scroll container) so it
 * stays put while the wall scrolls behind it.
 *
 * Not a Sheet on purpose: on desktop it docks beside the drawer rather than
 * centring over it. It still joins the shared layer plumbing, so Escape closes
 * the badge first (then the drawer), and the page stays locked behind it on
 * every host (drawer, public profile, own profile).
 */
export function BadgeViewer({ badge, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEscapeLayer(true, onClose);
  useScrollLock(true);
  useFocusReturn(true, ref);

  return (
    <div
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label={badge.name}
      tabIndex={-1}
      className="outline-none viewer-in-lg w-[calc(100vw-32px)] max-w-[420px] lg:w-[420px] bg-white rounded-3xl p-6
        shadow-[0px_0px_12px_0px_#0000000A] max-h-[80dvh] overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-3 mb-6">
        <span
          className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm/none ${
            badge.earned ? "bg-brand-soft text-brand" : "bg-surface text-nav-muted"
          }`}
        >
          {badge.earned ? <Medal className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          {badge.earned ? "Earned" : "Locked"}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close badge"
          className="w-8 h-8 shrink-0 rounded-full bg-surface text-nav-muted flex items-center justify-center
            cursor-pointer motion-safe:transition-colors hover:bg-nav-controls hover:text-heading"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex justify-center mb-6">
        <BadgeFace badge={badge} size="large" />
      </div>

      <p className={`text-sm/none mb-2 ${tierText(badge.tier)}`}>
        {tierLabel(badge.tier)}
        {badge.category && badge.category !== "limited" && (
          <span className="text-nav-muted"> · {CATEGORY_LABEL[badge.category as keyof typeof CATEGORY_LABEL] ?? badge.category}</span>
        )}
      </p>
      <h3 className="text-xl/none text-heading mb-3">{badge.name}</h3>
      <p className="text-base/[150%] text-nav-muted">{badge.description}</p>

      {/* Limited: your copy number, or how many are left. */}
      {badge.cap ? (
        <p className={`mt-4 rounded-2xl px-4 py-3 text-sm/[140%] ${
          badge.earned ? "bg-brand-soft text-brand" : badge.left === 0 ? "bg-surface text-nav-muted" : "bg-surface text-heading"
        }`}>
          {badge.earned
            ? `You hold copy ${limitedLine(badge)}.`
            : badge.left === 0
              ? `All ${badge.cap.toLocaleString("en-US")} copies have been taken.`
              : `Only ${badge.cap.toLocaleString("en-US")} will ever exist. ${(badge.left ?? badge.cap).toLocaleString("en-US")} left.`}
        </p>
      ) : null}

      {/* Locked with a count: how close you are. */}
      {!badge.earned && badge.progress && badge.progress.need > 1 && (
        <div className="mt-5">
          <div className="flex items-baseline justify-between text-sm/none">
            <span className="text-nav-muted">Your progress</span>
            <span className="text-heading tabular-nums">
              {badge.progress.have.toLocaleString("en-US")} of {badge.progress.need.toLocaleString("en-US")}
            </span>
          </div>
          <div className="mt-2.5 h-2 rounded-full bg-surface overflow-hidden" aria-hidden>
            <m.div
              className="h-full rounded-full bg-brand"
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(3, Math.min(100, (badge.progress.have / badge.progress.need) * 100))}%` }}
              transition={{ type: "spring", stiffness: 80, damping: 18, delay: 0.15 }}
            />
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-surface px-3 py-2 text-sm/none text-nav-muted">
          Held by {badge.holders.toLocaleString("en-US")}
          {typeof badge.share === "number" && badge.holders > 0 && ` (${sharePct(badge.share)} of players)`}
        </span>
        {badge.earned && badge.earnedAt && (
          <span className="rounded-full bg-surface px-3 py-2 text-sm/none text-nav-muted">
            Earned {new Date(badge.earnedAt * 1000).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" })}
          </span>
        )}
        {badge.minted && (
          <span className="rounded-full bg-brand-soft px-3 py-2 text-sm/none text-brand">
            Saved to wallet
          </span>
        )}
      </div>
    </div>
  );
}
