"use client";
import { useEffect } from "react";
import { AnimatePresence, m } from "framer-motion";
import { Check, Hand, Palette } from "lucide-react";
import { SwatchPopover } from "@/components/avatar/SwatchPopover";
import {
  AVATAR_BACKGROUNDS, AVATAR_CHARACTERS, AVATAR_TONES, avatarColor, avatarSrc,
  type AvatarChoice,
} from "@/lib/avatars";

/**
 * The avatar picker: a live preview flanked by two round tools (skin tone on
 * the left, background on the right, each opening a small pill of swatches),
 * and the twelve explorers drawn in the chosen tone and background, so what
 * you tap is exactly what you get. Controlled: the parent owns the choice and decides when
 * to save (onboarding, Edit profile and the global sheet all reuse this).
 */
export function AvatarStudio({
  value, onChange, disabled = false,
}: { value: AvatarChoice; onChange: (next: AvatarChoice) => void; disabled?: boolean }) {
  const set = (patch: Partial<AvatarChoice>) => { if (!disabled) onChange({ ...value, ...patch }); };
  const bg = avatarColor(value.background);

  // Warm the other skin tones of the current character, so switching tone in
  // the preview never waits on the network.
  useEffect(() => {
    for (const t of AVATAR_TONES) { const img = new Image(); img.src = avatarSrc(value.character, t.id); }
  }, [value.character]);

  return (
    <div className={disabled ? "pointer-events-none opacity-70" : ""}>
      {/* ── Preview, with its two tools either side ──────────────────────
          Skin tone on the left, background on the right: each is a round
          button in the current colour that opens a small pill of swatches. */}
      {/* Tools sit level with the preview's lower edge, so a swatch pill opens
          below the avatar and never covers what it's changing. */}
      <div className="flex items-end justify-center gap-5">
        <SwatchPopover
          label="Skin tone"
          align="start"
          options={AVATAR_TONES.map((t) => ({ id: t.id, name: t.name, color: t.swatch }))}
          value={value.tone}
          onChange={(tone) => set({ tone })}
          icon={<Hand className="w-[11px] h-[11px]" strokeWidth={2.25} />}
          disabled={disabled}
        />

        <div
          className="relative shrink-0 w-[128px] h-[128px] sm:w-[136px] sm:h-[136px] rounded-full overflow-hidden motion-safe:transition-colors motion-safe:duration-300"
          style={{ background: bg }}
        >
          <AnimatePresence initial={false}>
            <m.img
              key={`${value.character}-${value.tone}`}
              src={avatarSrc(value.character, value.tone)}
              alt="Your avatar"
              draggable={false}
              initial={{ opacity: 0, scale: 0.94, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 32, opacity: { duration: 0.18 } }}
              className="absolute inset-0 w-full h-full object-cover select-none"
            />
          </AnimatePresence>
        </div>

        <SwatchPopover
          label="Background"
          align="end"
          options={AVATAR_BACKGROUNDS.map((b) => ({ id: b.id, name: b.name, color: b.color }))}
          value={value.background}
          onChange={(background) => set({ background })}
          icon={<Palette className="w-[11px] h-[11px]" strokeWidth={2.25} />}
          disabled={disabled}
        />
      </div>

      {/* ── Characters ───────────────────────────────────────────────── */}
      <p className="mt-6 text-sm/none text-nav-muted">Explorer</p>
      <div role="radiogroup" aria-label="Explorer" className="mt-3 grid grid-cols-4 sm:grid-cols-6 gap-3">
        {AVATAR_CHARACTERS.map((c) => {
          const on = value.character === c.id;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              disabled={disabled}
              onClick={() => set({ character: c.id })}
              className={`relative aspect-square w-full rounded-full cursor-pointer outline-none
                motion-safe:transition-[box-shadow,transform] motion-safe:duration-200 motion-safe:active:scale-95
                focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2
                ${on ? "ring-[3px] ring-brand ring-offset-2 ring-offset-white" : "motion-safe:hover:scale-[1.05]"}`}
            >
              <span
                className="absolute inset-0 rounded-full overflow-hidden motion-safe:transition-colors motion-safe:duration-300"
                style={{ background: bg }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={avatarSrc(c.id, value.tone)}
                  alt=""
                  draggable={false}
                  decoding="async"
                  className="absolute inset-0 w-full h-full object-cover select-none"
                />
              </span>
              {on && (
                <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-brand text-white grid place-items-center ring-2 ring-white">
                  <Check className="w-3 h-3" strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
