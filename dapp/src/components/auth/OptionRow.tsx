"use client";
import { ArrowRight, Loader2 } from "lucide-react";

interface Props {
  label: string;
  /** Optional second line under the label (who this option is for). */
  hint?: string;
  /** Path to a 1:1 logo, rendered as its own 36px circle. */
  iconSrc?: string;
  /** Fallback when a connector ships no artwork. */
  iconFallback?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Swaps the trailing arrow for a spinner. */
  busy?: boolean;
}

/**
 * One tappable sign-in option: circular logo, label, trailing arrow.
 *
 * On hover the logo lifts a touch and the arrow slides toward the edge — a
 * small nudge that makes the row feel like a door rather than a label. Both are
 * `motion-safe`, so anyone with reduced motion enabled gets the colour change
 * only.
 */
export function OptionRow({ label, hint, iconSrc, iconFallback, onClick, disabled, busy }: Props) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className={`group w-full border border-line rounded-full flex justify-between items-center gap-3 min-h-12 py-1.5 pl-1.5 pr-4
        motion-safe:transition-[background-color,border-color] hover:bg-surface hover:border-nav-controls
        ${disabled || busy ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span className="flex gap-x-3 items-center min-w-0">
        <span className="w-9 h-9 shrink-0 rounded-full overflow-hidden flex items-center justify-center bg-surface motion-safe:transition-transform motion-safe:duration-200 group-hover:motion-safe:scale-105">
          {iconSrc
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={iconSrc} alt="" width={36} height={36} className="w-9 h-9 object-cover" />
            : iconFallback}
        </span>
        <span className="flex flex-col gap-y-0.5 text-left min-w-0">
          {/* Wraps to a second line rather than cutting a partner's name off on phones. */}
          <span className="text-[15px]/[125%] text-heading line-clamp-2">{label}</span>
          {hint && <span className="text-xs/[130%] text-nav-muted">{hint}</span>}
        </span>
      </span>

      {busy
        ? <Loader2 className="w-4 h-4 shrink-0 text-nav-muted animate-spin" />
        : <ArrowRight className="w-4 h-4 shrink-0 text-nav-muted motion-safe:transition-transform motion-safe:duration-200 group-hover:motion-safe:translate-x-1" />}
    </button>
  );
}
