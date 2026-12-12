"use client";
import { useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { m } from "framer-motion";
import { useEscapeLayer, useFocusReturn, useScrollLock } from "@/components/ui/layers";

const subscribeNoop = () => () => {};

/**
 * The avatar studio's surface. Full screen on phones (the avatar deserves the
 * room, like a camera or a photo editor); a centred card on wide screens.
 * Escape, scroll lock and focus handling come from the same layer hooks every
 * sheet uses, so it stacks correctly with them.
 *
 * `left` and `right` are the top bar's two actions (close or skip, save or
 * next); they sit over the avatar's side of the layout.
 */
export function StudioShell({
  label, onClose, dismissible = true, left, right, children, zIndex = 1500, compact = false,
}: {
  label: string;
  /** Content without the options panel (the share step): a small card on wide screens. */
  compact?: boolean;
  onClose: () => void;
  dismissible?: boolean;
  left: React.ReactNode;
  right: React.ReactNode;
  children: React.ReactNode;
  zIndex?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  useEscapeLayer(mounted, () => { if (dismissible) onClose(); });
  useScrollLock(mounted);
  useFocusReturn(mounted, ref);
  if (!mounted) return null;

  return createPortal(
    <m.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      onClick={() => { if (dismissible) onClose(); }}
      className="fixed inset-0 font-sans bg-[#F2F2F4] lg:bg-[#0000000A] lg:backdrop-blur-md lg:grid lg:place-items-center lg:p-6"
      style={{ zIndex }}
    >
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        initial={{ y: 24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 380, damping: 34 }}
        layout
        className={`relative h-full w-full flex flex-col outline-none overflow-hidden bg-[#F2F2F4]
          lg:rounded-3xl lg:shadow-[0_24px_80px_-24px_rgba(18,22,7,0.35)]
          ${compact
            ? "lg:h-auto lg:max-h-[calc(100dvh-48px)] lg:w-[min(560px,calc(100vw-48px))]"
            : "lg:h-[min(700px,calc(100dvh-48px))] lg:w-[min(1040px,calc(100vw-48px))] lg:flex-row"}`}
      >
        {/* Top bar, over the avatar's side. */}
        <div
          className={`absolute z-20 top-0 left-0 right-0 ${compact ? "" : "lg:right-[460px]"} flex items-center justify-between gap-3 px-4 lg:px-6`}
          style={{ paddingTop: "calc(12px + env(safe-area-inset-top, 0px))" }}
        >
          {left}
          {right}
        </div>
        {children}
      </m.div>
    </m.div>,
    document.body,
  );
}

/** The round close button for the top bar. */
export function ShellClose({ onClick, disabled, label = "Close", children }: {
  onClick: () => void; disabled?: boolean; label?: string; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="h-10 min-w-10 px-2.5 rounded-full bg-white/90 text-heading grid place-items-center text-sm/none
        shadow-[0_2px_10px_-4px_rgba(18,22,7,0.25)] cursor-pointer outline-none
        motion-safe:transition-transform motion-safe:active:scale-95 focus-visible:ring-2 focus-visible:ring-brand
        disabled:opacity-40 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

/** The primary pill for the top bar (Save, Next). */
export function ShellAction({ onClick, disabled, children }: {
  onClick: () => void; disabled?: boolean; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-10 px-5 rounded-full bg-brand text-white text-[15px]/none font-medium inline-flex items-center gap-2
        shadow-[0_6px_16px_-6px_rgba(39,39,226,0.6)] cursor-pointer outline-none
        motion-safe:transition-[transform,background-color] motion-safe:active:scale-95 hover:bg-brand/90
        focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2
        disabled:bg-[#A4A4A4] disabled:shadow-none disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}
