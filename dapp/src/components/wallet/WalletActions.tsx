"use client";
import { useState } from "react";
import clsx from "clsx";
import type { LucideIcon } from "lucide-react";

export interface WalletAction {
  id: string;
  label: string;
  Icon: LucideIcon;
  /** neutral: grey (Send) · soft: brand tint (Add money) · solid: brand blue (Withdraw). */
  tone: "neutral" | "soft" | "solid";
  /** Its panel is open. */
  pressed: boolean;
  onClick: () => void;
}

const TONE: Record<WalletAction["tone"], { idle: string; on: string }> = {
  neutral: { idle: "bg-surface text-heading hover:bg-[#ECECEC]", on: "bg-[#E6E6E6] text-heading" },
  soft: { idle: "bg-brand-soft text-brand hover:bg-[#DFDFFA]", on: "bg-[#DADAF8] text-brand" },
  solid: { idle: "bg-brand text-white hover:bg-brand/90", on: "bg-brand/85 text-white" },
};

// One curve for the whole row, so the growing button and the shrinking ones
// move as one piece: a quick start and a long, soft landing.
const EASE = "ease-[cubic-bezier(0.22,1,0.36,1)] duration-[460ms]";

/**
 * The wallet's money buttons as one row of round icons. One of them is always
 * open with its name (the panel that's open, else the featured one), so the row
 * never reads as a puzzle. Pointing at or tabbing to another grows it to show
 * its name while the rest fold back to icons. On phones a tap simply opens that
 * panel, and its button becomes the open one.
 */
export function WalletActions({ actions, featured }: { actions: WalletAction[]; featured?: string }) {
  // Only a real mouse or keyboard focus moves the open button: a touch would
  // otherwise leave a "hover" behind after the tap.
  const [hot, setHot] = useState<string | null>(null);
  const pressed = actions.find((a) => a.pressed)?.id;
  const open = actions.length === 1 ? actions[0].id : hot ?? pressed ?? featured ?? actions[0].id;

  return (
    <div
      className="flex gap-2"
      onPointerLeave={() => setHot(null)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHot(null); }}
    >
      {actions.map(({ id, label, Icon, tone, pressed: isPressed, onClick }) => {
        const isOpen = id === open;
        return (
          <button
            key={id}
            type="button"
            onClick={onClick}
            aria-pressed={isPressed}
            aria-label={label}
            title={isOpen ? undefined : label}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") setHot(id); }}
            onFocus={(e) => {
              let keyboard = false;
              try { keyboard = e.currentTarget.matches(":focus-visible"); } catch { /* old browsers */ }
              if (keyboard) setHot(id);
            }}
            className={clsx(
              "h-11 min-w-11 basis-11 min-[360px]:h-12 min-[360px]:min-w-12 min-[360px]:basis-12 rounded-full flex items-center justify-center overflow-hidden cursor-pointer select-none",
              "outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2",
              "motion-safe:transition-[flex-grow,padding,background-color,transform]", EASE,
              "active:scale-[0.96]",
              isOpen ? "grow px-4 min-[400px]:px-5" : "grow-0 px-0",
              isPressed ? TONE[tone].on : TONE[tone].idle,
            )}
          >
            <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={tone === "soft" ? 2.25 : 2} aria-hidden />
            {/* The name slides open from zero width (grid 0fr → 1fr), so nothing jumps. */}
            <span
              aria-hidden
              className={clsx(
                "grid motion-safe:transition-[grid-template-columns,margin]", EASE,
                isOpen ? "grid-cols-[1fr] ml-2" : "grid-cols-[0fr] ml-0",
              )}
            >
              {/* The words fade in a beat after the button starts to grow (and out at
                  once), so no half-cut letters show while it moves. */}
              <span className={clsx(
                "overflow-hidden whitespace-nowrap text-[14px]/none min-[360px]:text-[15px]/none motion-safe:transition-opacity",
                isOpen ? "opacity-100 duration-300 delay-150" : "opacity-0 duration-100 delay-0",
              )}>{label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
