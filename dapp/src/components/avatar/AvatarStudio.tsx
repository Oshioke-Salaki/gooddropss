"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, m, useAnimationControls, useReducedMotion, type PanInfo } from "framer-motion";
import { Ban, Check, Lock, Redo2, Shuffle, Undo2 } from "lucide-react";
import { KitAvatar } from "@/components/avatar/KitAvatar";
import { useLookHistory } from "@/components/avatar/useLookHistory";
import {
  EXPRESSIVE_FACES, KIT, kitColor, kitIcon, kitPattern, kitThumb, lockedIn, randomLook, unlockLabel,
  type KitLook, type KitOption, type KitSlot,
} from "@/lib/avatarKit";

// ── What the panel shows ────────────────────────────────────────────────────

/** `colourSlot`: the slot whose options are this one's colours (hair takes hair colour). */
type Section = { slot: KitSlot; kind: "tiles" | "swatches"; label: string; colourSlot?: KitSlot };
type Tab = { id: string; label: string; sections: Section[] };

const TABS: Tab[] = [
  { id: "skin", label: "Skin tone", sections: [
    { slot: "tone", kind: "tiles", label: "Skin tone" },
    { slot: "details", kind: "tiles", label: "Face details" },
  ] },
  { id: "hair", label: "Hair", sections: [{ slot: "hair", kind: "tiles", label: "Hair", colourSlot: "hairColor" }] },
  { id: "face", label: "Expression", sections: [{ slot: "expression", kind: "tiles", label: "Expression" }] },
  { id: "beard", label: "Beard", sections: [{ slot: "beard", kind: "tiles", label: "Beard", colourSlot: "beardColor" }] },
  { id: "top", label: "Top", sections: [{ slot: "top", kind: "tiles", label: "Top" }] },
  { id: "hat", label: "Hat", sections: [{ slot: "hat", kind: "tiles", label: "Hat" }] },
  { id: "eyes", label: "Eyewear", sections: [{ slot: "eyes", kind: "tiles", label: "Eyewear" }] },
  { id: "gear", label: "Gear", sections: [{ slot: "gear", kind: "tiles", label: "Gear" }] },
  { id: "backdrop", label: "Backdrop", sections: [
    { slot: "color", kind: "swatches", label: "Backdrop colour" },
    { slot: "pattern", kind: "tiles", label: "Pattern" },
  ] },
];

/** The tabs this look can use: expressions only where they've been drawn. */
const tabsFor = (look: KitLook) => TABS.filter((t) => t.id !== "face" || EXPRESSIVE_FACES.has(look.face));

// Tiles show the option on its own (one small image); the avatar above shows
// it worn. A calm grey lets every item read the same way.
const TILE_BG = "#F2F2F4";

const optionOf = (slot: KitSlot, id: string) => KIT[slot].find((o) => o.id === id);

/** One tile per style: the plain item, or the colour of it you're wearing. */
function tilesFor(slot: KitSlot, look: KitLook): KitOption[] {
  const cur = optionOf(slot, look[slot]);
  const seen = new Set<string>();
  const out: KitOption[] = [];
  for (const o of KIT[slot]) {
    if (!o.style) { out.push(o); continue; }
    if (seen.has(o.style)) continue;
    seen.add(o.style);
    out.push(cur?.style === o.style ? cur : o);
  }
  return out;
}

// ── The studio ──────────────────────────────────────────────────────────────

/**
 * The avatar studio's body: the avatar and its controls, then the options
 * panel (icon tabs; swipe to move between them). Controlled: the parent owns
 * the look and saves it. `finds` (drops this person has found) marks earned
 * items: they can be tried on, and the parent won't save them until earned.
 * Lays itself out to fill StudioShell: stacked on phones, side by side wide.
 */
export function AvatarStudio({
  value, onChange, finds = 0, disabled = false,
}: { value: KitLook; onChange: (next: KitLook) => void; finds?: number; disabled?: boolean }) {
  const { change, undo, redo, canUndo, canRedo } = useLookHistory(value, onChange);
  const reduce = useReducedMotion();
  const bump = useAnimationControls();

  const commit = useCallback((next: KitLook) => {
    if (disabled) return;
    change(next);
    if (!reduce) void bump.start({ scale: [1, 1.03, 1], transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] } });
  }, [disabled, change, reduce, bump]);

  const set = useCallback((slot: KitSlot, id: string) => {
    if (value[slot] === id) return;
    const next = { ...value, [slot]: id };
    // Switching to female takes the beard off (it's one tap to add back).
    if (slot === "face" && id === "b") next.beard = "none";
    // A beard that matched the hair keeps matching; one picked apart stays put.
    if (slot === "hairColor" && value.beardColor === value.hairColor) next.beardColor = id;
    commit(next);
  }, [value, commit]);

  // Shuffle keeps who you are (body and skin) and dresses you up.
  const shuffle = () => {
    const r = randomLook(finds);
    commit({ ...r, face: value.face, tone: value.tone, beard: value.face === "b" ? "none" : r.beard });
  };

  const locked = lockedIn(value, finds);

  return (
    <>
      {/* ── The avatar ──────────────────────────────────────────────── */}
      <div
        className="relative flex-1 min-h-0 flex flex-col items-center justify-center px-4 pb-4 lg:pb-8"
        style={{ paddingTop: "calc(64px + env(safe-area-inset-top, 0px))" }}
      >
        <m.div animate={bump} className="aspect-square" style={{ width: "min(64vw, 34dvh, 340px)" }}>
          <KitAvatar look={value} size={512} live className="w-full h-full shadow-[0_18px_40px_-18px_rgba(18,22,7,0.45)]" />
        </m.div>

        <div className="mt-5 w-full max-w-[400px] flex items-center justify-between gap-2">
          <div className="flex rounded-full bg-white shadow-[0_2px_10px_-4px_rgba(18,22,7,0.25)]">
            <RoundTool label="Undo" onClick={undo} disabled={!canUndo || disabled}><Undo2 className="w-[18px] h-[18px]" /></RoundTool>
            <span className="w-px my-2.5 bg-line" />
            <RoundTool label="Redo" onClick={redo} disabled={!canRedo || disabled}><Redo2 className="w-[18px] h-[18px]" /></RoundTool>
          </div>
          <BodySwitch value={value.face} onChange={(id) => set("face", id)} disabled={disabled} />
          <div className="rounded-full bg-white shadow-[0_2px_10px_-4px_rgba(18,22,7,0.25)]">
            <RoundTool label="Shuffle" onClick={shuffle} disabled={disabled}><Shuffle className="w-[18px] h-[18px]" /></RoundTool>
          </div>
        </div>

        <div className="h-5 mt-3 flex items-center" aria-live="polite">
          <AnimatePresence initial={false} mode="wait">
            {locked.length > 0 && (
              <m.p
                key={locked[0][1].id}
                initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="inline-flex items-center gap-1.5 text-[13px]/none text-heading"
              >
                <Lock className="w-3.5 h-3.5 text-streak" strokeWidth={2.25} />
                {locked[0][1].name}: {unlockLabel(locked[0][1]).toLowerCase()} to wear it
              </m.p>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── The options ─────────────────────────────────────────────── */}
      <OptionsPanel look={value} finds={finds} onPick={set} disabled={disabled} />
    </>
  );
}

function RoundTool({ label, onClick, disabled, children }: {
  label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="w-10 h-10 rounded-full text-heading grid place-items-center cursor-pointer outline-none
        motion-safe:transition-[transform,opacity] motion-safe:active:scale-90 focus-visible:ring-2 focus-visible:ring-brand
        disabled:opacity-30 disabled:cursor-default"
    >
      {children}
    </button>
  );
}

function BodySwitch({ value, onChange, disabled }: { value: string; onChange: (id: string) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Body" className="flex p-1 rounded-full bg-white shadow-[0_2px_10px_-4px_rgba(18,22,7,0.25)]">
      {KIT.face.map((o) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.id)}
            className={`relative h-8 px-3.5 sm:px-4 rounded-full text-sm/none cursor-pointer outline-none
              focus-visible:ring-2 focus-visible:ring-brand motion-safe:transition-colors
              ${on ? "text-white" : "text-heading"}`}
          >
            {on && (
              <m.span layoutId="kit-body" className="absolute inset-0 rounded-full bg-heading"
                transition={{ type: "spring", stiffness: 520, damping: 40 }} />
            )}
            <span className="relative">{o.name}</span>
          </button>
        );
      })}
    </div>
  );
}

// ── Panel: icon tabs and the open category ─────────────────────────────────

function OptionsPanel({ look, finds, onPick, disabled }: {
  look: KitLook; finds: number; onPick: (slot: KitSlot, id: string) => void; disabled?: boolean;
}) {
  const tabs = tabsFor(look);
  const [tabId, setTabId] = useState<Tab["id"]>(tabs[0].id);
  const found = tabs.findIndex((t) => t.id === tabId);
  const tab = found < 0 ? 0 : found;
  const [dir, setDir] = useState(0);
  const reduce = useReducedMotion();
  const dragging = useRef(false);
  const railRef = useRef<HTMLDivElement>(null);

  const go = useCallback((i: number) => {
    const next = Math.max(0, Math.min(tabs.length - 1, i));
    if (next === tab) return;
    setDir(next > tab ? 1 : -1);
    setTabId(tabs[next].id);
  }, [tab, tabs]);

  useEffect(() => {
    railRef.current?.querySelector<HTMLElement>(`[data-tab="${tab}"]`)
      ?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", inline: "center", block: "nearest" });
  }, [tab, reduce]);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x < -48 || info.velocity.x < -420) go(tab + 1);
    else if (info.offset.x > 48 || info.velocity.x > 420) go(tab - 1);
    // Let the tap that ends a drag pass before tiles listen again.
    setTimeout(() => { dragging.current = false; }, 60);
  };
  const pick = (slot: KitSlot, id: string) => { if (!dragging.current && !disabled) onPick(slot, id); };

  return (
    <div
      className="shrink-0 h-[min(52dvh,460px)] lg:h-full lg:w-[460px] bg-white rounded-t-[28px] lg:rounded-none
        shadow-[0_-10px_30px_-18px_rgba(18,22,7,0.3)] lg:shadow-none lg:border-l lg:border-line flex flex-col"
    >
      <div
        ref={railRef}
        role="tablist"
        aria-label="Avatar parts"
        className="relative shrink-0 flex px-2 pt-2 border-b border-line overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((t, i) => {
          const on = i === tab;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              data-tab={i}
              aria-selected={on}
              aria-label={t.label}
              title={t.label}
              onClick={() => go(i)}
              className="relative flex-1 min-w-[40px] h-14 grid place-items-center cursor-pointer outline-none
                focus-visible:bg-surface rounded-t-xl [&:hover>img]:opacity-80"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={kitIcon(t.id)}
                alt=""
                draggable={false}
                className={`w-8 h-8 object-contain select-none motion-safe:transition-[filter,opacity,transform] motion-safe:duration-200
                  ${on ? "scale-110" : "grayscale opacity-45"}`}
              />
              {on && (
                <m.span layoutId="kit-tab" className="absolute bottom-0 left-2.5 right-2.5 h-[2.5px] rounded-full bg-brand"
                  transition={{ type: "spring", stiffness: 520, damping: 42 }} />
              )}
            </button>
          );
        })}
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <AnimatePresence initial={false} custom={dir} mode="popLayout">
          <m.div
            key={tabs[tab].id}
            custom={dir}
            variants={{
              enter: (d: number) => ({ x: reduce ? 0 : d * 56, opacity: 0 }),
              center: { x: 0, opacity: 1 },
              exit: (d: number) => ({ x: reduce ? 0 : d * -56, opacity: 0 }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: "spring", stiffness: 420, damping: 38, opacity: { duration: 0.16 } }}
            drag="x"
            dragDirectionLock
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.16}
            onDragStart={() => { dragging.current = true; }}
            onDragEnd={onDragEnd}
            className="absolute inset-0 px-5 lg:px-6 pt-4 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{ paddingBottom: "calc(20px + env(safe-area-inset-bottom, 0px))" }}
          >
            {tabs[tab].sections.map((sec) => (
              <SectionView key={sec.slot} sec={sec} look={look} finds={finds} onPick={pick} />
            ))}
          </m.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

type Chip = { id: string; name: string; src: string | null; swatch?: string; on: boolean; pick: () => void };

/**
 * The colours for what's being worn, each shown as the thing itself in that
 * colour (your hairstyle in each hair colour, the hoodie in each colourway).
 */
function colourChips(sec: Section, look: KitLook, onPick: (slot: KitSlot, id: string) => void): Chip[] {
  if (sec.colourSlot) {
    const cs = sec.colourSlot;
    return KIT[cs].map((c) => ({
      id: c.id, name: c.name, swatch: c.swatch, on: look[cs] === c.id,
      src: kitThumb(sec.slot, look[sec.slot], { ...look, [cs]: c.id }),
      pick: () => onPick(cs, c.id),
    }));
  }
  const cur = optionOf(sec.slot, look[sec.slot]);
  if (!cur?.style) return [];
  return KIT[sec.slot].filter((o) => o.style === cur.style).map((o) => ({
    id: o.id, name: o.name, swatch: o.swatch, on: look[sec.slot] === o.id,
    src: kitThumb(sec.slot, o.id, look),
    pick: () => onPick(sec.slot, o.id),
  }));
}

function SectionView({ sec, look, finds, onPick }: {
  sec: Section; look: KitLook; finds: number; onPick: (slot: KitSlot, id: string) => void;
}) {
  const current = optionOf(sec.slot, look[sec.slot]);
  const hasColours = !!sec.colourSlot || KIT[sec.slot].some((o) => o.style);
  const chips = hasColours ? colourChips(sec, look, onPick) : [];
  const colourName = sec.colourSlot && current?.id !== "none" ? optionOf(sec.colourSlot, look[sec.colourSlot])?.name : undefined;

  return (
    <section className="mb-6 last:mb-0">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h3 className="text-[15px]/none text-heading">{sec.label}</h3>
        <span className="text-sm/none text-nav-muted truncate">
          {current?.name}{colourName ? `, ${colourName.toLowerCase()}` : ""}
        </span>
      </div>

      {sec.kind === "swatches" ? (
        <div role="radiogroup" aria-label={sec.label} className="flex flex-wrap gap-3">
          {KIT[sec.slot].map((o) => (
            <Swatch key={o.id} option={o} on={look[sec.slot] === o.id} onPick={() => onPick(sec.slot, o.id)} />
          ))}
        </div>
      ) : (
        <>
          {hasColours && (
            // Always the same height, so the grid below never jumps.
            <div role="radiogroup" aria-label="Colour"
              className="h-[60px] mb-3 -mx-1 px-1 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {chips.length > 1 && chips.every((c) => c.src)
                ? chips.map((c) => <ColourChip key={c.id} chip={c} />)
                : <span className="text-[13px]/none text-nav-muted">
                    {current && current.id !== "none" ? "Comes in one colour" : "Pick one to see its colours"}
                  </span>}
            </div>
          )}
          <div role="radiogroup" aria-label={sec.label} className="grid grid-cols-4 lg:grid-cols-5 gap-2.5">
            {tilesFor(sec.slot, look).map((o) => (
              <Tile
                key={o.style ?? o.id}
                slot={sec.slot}
                option={o}
                look={{ ...look, [sec.slot]: o.id }}
                on={o.style ? current?.style === o.style : look[sec.slot] === o.id}
                locked={!!o.finds && finds < o.finds}
                onPick={() => onPick(sec.slot, o.id)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function ColourChip({ chip }: { chip: Chip }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chip.on}
      aria-label={chip.name}
      title={chip.name}
      onClick={chip.pick}
      className={`relative shrink-0 w-12 h-12 rounded-xl cursor-pointer outline-none
        motion-safe:transition-[box-shadow,transform] motion-safe:duration-200 motion-safe:active:scale-90
        focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2
        ${chip.on ? "ring-2 ring-brand ring-offset-2 ring-offset-white" : "motion-safe:hover:scale-105"}`}
      style={{ background: TILE_BG }}
    >
      {chip.src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={chip.src} alt="" draggable={false} loading="lazy" decoding="async"
          className="absolute inset-0 w-full h-full object-contain p-0.5 select-none rounded-xl" />
      )}
      {/* The colour itself, so close shades still read apart. */}
      <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full ring-2 ring-white"
        style={{ background: chip.swatch }} />
    </button>
  );
}

function Tile({ slot, option, look, on, locked, onPick }: {
  slot: KitSlot; option: KitOption; look: KitLook; on: boolean; locked: boolean; onPick: () => void;
}) {
  const thumb = kitThumb(slot, option.id, look);
  const pattern = slot === "pattern" ? kitPattern(option.id, 128) : null;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={locked ? `${option.name}, locked: ${unlockLabel(option)}` : option.name}
      title={option.name}
      onClick={onPick}
      className={`relative aspect-square w-full rounded-2xl cursor-pointer outline-none
        motion-safe:transition-[box-shadow,transform] motion-safe:duration-200 motion-safe:active:scale-[0.94]
        focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2
        ${on ? "ring-[2.5px] ring-brand ring-offset-2 ring-offset-white" : "motion-safe:hover:scale-[1.03]"}`}
    >
      <span
        className="absolute inset-0 rounded-2xl overflow-hidden grid place-items-center"
        style={{ background: slot === "pattern" ? kitColor(look) : TILE_BG }}
      >
        {thumb || pattern ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={(thumb ?? pattern)!}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            className={`select-none ${pattern ? "absolute inset-0 w-full h-full object-cover" : "w-full h-full object-contain p-1.5 drop-shadow-[0_1px_2px_rgba(18,22,7,0.14)]"}`}
          />
        ) : slot === "pattern" ? null : (
          <span className="flex flex-col items-center gap-1 text-nav-muted">
            <Ban className="w-5 h-5" strokeWidth={1.75} />
            <span className="text-[11px]/none">None</span>
          </span>
        )}
        {locked && <span className="absolute inset-0 bg-white/50" />}
      </span>
      {locked && (
        <span className="absolute top-1.5 right-1.5 h-5 px-1.5 rounded-full bg-heading/85 text-white text-[10px]/none inline-flex items-center gap-1">
          <Lock className="w-2.5 h-2.5" strokeWidth={2.5} />
          {option.finds}
        </span>
      )}
      {on && (
        <m.span
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 600, damping: 26 }}
          className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-brand text-white grid place-items-center ring-2 ring-white"
        >
          <Check className="w-3 h-3" strokeWidth={3} />
        </m.span>
      )}
    </button>
  );
}

function Swatch({ option, on, onPick }: { option: KitOption; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={option.name}
      title={option.name}
      onClick={onPick}
      className={`w-10 h-10 rounded-full cursor-pointer outline-none
        motion-safe:transition-[box-shadow,transform] motion-safe:duration-200 motion-safe:active:scale-90
        focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2
        shadow-[inset_0_0_0_1px_rgba(18,22,7,0.08)]
        ${on ? "ring-[2.5px] ring-brand ring-offset-2 ring-offset-white" : "motion-safe:hover:scale-110"}`}
      style={{ background: option.swatch }}
    />
  );
}
