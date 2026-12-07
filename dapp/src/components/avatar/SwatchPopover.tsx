"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, m } from "framer-motion";
import { useEscapeLayer } from "@/components/ui/layers";

export interface SwatchOption { id: string; name: string; color: string }

/**
 * One round tool button (filled with the current colour) that opens a small
 * pill of colour swatches anchored to it, like the skin-tone bubble on a phone
 * keyboard: tap a swatch and it's applied and the pill closes; the preview it
 * sits beside updates at once.
 *
 * Keyboard: Enter/Space opens; arrow keys move between swatches and apply them
 * live; Enter/Space or Tab confirms; Escape closes without leaving the sheet
 * behind (it's the top Escape layer while open). Focus returns to the button.
 */
export function SwatchPopover({
  label, options, value, onChange, align, icon, disabled = false,
}: {
  /** Plain-language name, e.g. "Skin tone". */
  label: string;
  options: SwatchOption[];
  value: string;
  onChange: (id: string) => void;
  /** Which edge of the button the pill lines up with, so it stays on screen. */
  align: "start" | "end";
  /** A small mark drawn on the button so it reads as a tool, not a dot. */
  icon: React.ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const swatchRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const popId = useId();
  const current = options.find((o) => o.id === value) ?? options[0];

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  // Escape closes the pill only, never the sheet underneath.
  useEscapeLayer(open, () => close());

  // A tap or click anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, close]);

  // Opening puts focus on the chosen swatch, so arrows start from there.
  useEffect(() => {
    if (!open) return;
    const i = Math.max(0, options.findIndex((o) => o.id === value));
    const t = requestAnimationFrame(() => swatchRefs.current[i]?.focus());
    return () => cancelAnimationFrame(t);
    // Only on open: moving focus on every live change would fight the arrows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  function onSwatchKey(e: React.KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step) {
      e.preventDefault();
      const n = (i + step + options.length) % options.length;
      onChange(options[n].id);
      swatchRefs.current[n]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div ref={wrapRef} className="relative flex flex-col items-center gap-1.5">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={`${label}: ${current.name}. Change`}
        className={`relative w-11 h-11 rounded-full cursor-pointer outline-none grid place-items-center
          shadow-[0_1px_2px_rgba(18,22,7,.12)] ring-[3px] ring-white
          motion-safe:transition-transform motion-safe:duration-200 motion-safe:active:scale-95
          focus-visible:ring-brand disabled:cursor-not-allowed
          ${open ? "motion-safe:scale-105" : "motion-safe:hover:scale-105"}`}
        style={{ background: current.color }}
      >
        {/* The icon sits on a small white disc so it reads on every colour. */}
        <span className="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full bg-white text-heading grid place-items-center shadow-[0_1px_2px_rgba(18,22,7,.18)]">
          {icon}
        </span>
      </button>
      <span aria-hidden="true" className="text-xs/none text-nav-muted whitespace-nowrap">{label}</span>

      <AnimatePresence>
        {open && (
          <m.div
            id={popId}
            role="radiogroup"
            aria-label={label}
            initial={{ opacity: 0, scale: 0.9, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: -2 }}
            transition={{ type: "spring", stiffness: 520, damping: 34, opacity: { duration: 0.12 } }}
            style={{ transformOrigin: align === "start" ? "22px 0" : "calc(100% - 22px) 0" }}
            className={`absolute top-[calc(100%+10px)] z-20 ${align === "start" ? "left-0" : "right-0"}`}
          >
            {/* Pointer back to the button it came from. */}
            <span
              aria-hidden="true"
              className={`absolute -top-[5px] w-3 h-3 rotate-45 bg-white rounded-[2px]
                shadow-[-1px_-1px_1px_rgba(18,22,7,.05)] ${align === "start" ? "left-[16px]" : "right-[16px]"}`}
            />
            <div className="relative flex items-center gap-1 p-1 rounded-full bg-white shadow-[0_8px_28px_rgba(18,22,7,.16),0_0_0_1px_rgba(18,22,7,.05)]">
              {options.map((o, i) => {
                const on = o.id === value;
                return (
                  <button
                    key={o.id}
                    ref={(el) => { swatchRefs.current[i] = el; }}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={o.name}
                    title={o.name}
                    tabIndex={on ? 0 : -1}
                    onClick={() => { onChange(o.id); close(); }}
                    onKeyDown={(e) => onSwatchKey(e, i)}
                    className="w-10 h-10 rounded-full grid place-items-center cursor-pointer outline-none group"
                  >
                    <span
                      className={`block rounded-full motion-safe:transition-[width,height,box-shadow] motion-safe:duration-150
                        group-focus-visible:shadow-[0_0_0_2px_#fff,0_0_0_4px_var(--color-brand)]
                        ${on ? "w-7 h-7 shadow-[0_0_0_2px_#fff,0_0_0_4px_var(--color-heading)]" : "w-8 h-8 group-hover:w-[34px] group-hover:h-[34px]"}`}
                      style={{ background: o.color, ...(on ? {} : { boxShadow: "inset 0 0 0 1px rgba(18,22,7,.08)" }) }}
                    />
                  </button>
                );
              })}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
