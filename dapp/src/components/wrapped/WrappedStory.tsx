"use client";
// The Wrapped player: full screen on a phone, a 9:16 card on a computer.
// Tap the right side (or →, space) for the next slide, the left side (or ←)
// to go back, hold to pause, Esc to close. Each card has its own share
// button; the summary holds the big share buttons, and your own Wrapped
// ends with a rating card.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WrappedStats } from "@/lib/wrapped/stats";
import type { WrappedWords } from "@/lib/wrapped/copy";
import { cardShare, PLAYS, slidesFor, WAITS, type SlideId } from "@/lib/wrapped/slides";
import { useEscapeLayer, useScrollLock } from "@/components/ui/layers";
import { useProfiles } from "@/hooks/useProfile";
import { ShareIcon, Slide, THEMES, themeStyle } from "./WrappedSlides";
import { copyWrappedLink, fetchStoryImage, saveImage, shareWrapped } from "./wrappedShare";
import { useWrappedMusic } from "./useWrappedMusic";
import s from "./wrapped.module.css";

const SLIDE_MS = 7000;
const HOLD_MS = 220;

interface Props {
  stats: WrappedStats;
  words: WrappedWords;
  address: string;
  own: boolean;
  onClose: () => void;
}

/** Which image a card shares: its own, or the summary for cards without one. */
function shareKey(id: SlideId, st: WrappedStats, persona: string): SlideId | null {
  return cardShare(id, st, persona) ? id : null;
}

export function WrappedStory({ stats, words, address, own, onClose }: Props) {
  const slides = useMemo<SlideId[]>(
    () => [...slidesFor(stats).filter((x) => own || x !== "cashout"), ...(own ? ["rate" as const] : [])],
    [stats, own],
  );
  const [idx, setIdx] = useState(0);
  const [held, setHeld] = useState(false);
  const [run, setRun] = useState(0); // bumps on replay so every slide re-animates
  const [note, setNote] = useState("");
  const [toast, setToast] = useState("");
  const images = useRef(new Map<string, Blob | null>());
  const fill = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const under = useRef(THEMES.intro.bg); // the colour the next card rises over
  const origin = useRef("50% 100%"); // where the next card's colour floods out from
  // Fetch the faces of their people now, so the fans card opens with them there.
  const people = useMemo(
    () => [...(stats.hid.topFinders ?? []).map((p) => p.wallet), ...(stats.found.topHider ? [stats.found.topHider.wallet] : [])],
    [stats],
  );
  useProfiles(people);
  const id = slides[idx];
  const theme = THEMES[id];
  const waits = WAITS.has(id);
  const last = idx === slides.length - 1;
  const music = useWrappedMusic(id);

  useScrollLock(true);
  useEscapeLayer(true, onClose);

  // Counts for the admin page: one open per visit, and who reached the summary.
  useEffect(() => { report(own ? "open" : "view", address, `open:${address}`); }, [own, address]);
  useEffect(() => { if (own && id === "share") report("finish", address, `finish:${address}`); }, [own, id, address]);

  const go = useCallback((d: number, from = "50% 100%") => {
    origin.current = from;
    setIdx((i) => Math.max(0, Math.min(slides.length - 1, i + d)));
  }, [slides.length]);

  // New slide: start its bar from zero; remember this colour for the next wave.
  useEffect(() => {
    elapsed.current = 0;
    setNote("");
    const t = setTimeout(() => { under.current = theme.bg; }, 750);
    return () => clearTimeout(t);
  }, [idx, run, theme.bg]);

  // The bar and the clock. Written straight to the DOM: no re-render per frame.
  useEffect(() => {
    let raf = 0, prev = performance.now();
    const tick = (t: number) => {
      const dt = t - prev; prev = t;
      if (!held && !waits && document.visibilityState === "visible") elapsed.current += dt;
      const p = waits ? (last || id === "share" ? 1 : 0) : Math.min(1, elapsed.current / SLIDE_MS);
      fill.current?.style.setProperty("--p", String(p));
      if (p >= 1 && !last && !waits) { go(1); return; } // cards that wait never move on by themselves
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [idx, id, held, waits, last, go, run]);

  // Get this card's share image ready, so the share sheet opens straight away on tap.
  const key = shareKey(id, stats, words.persona) ?? "summary";
  useEffect(() => {
    if (!own || images.current.has(key)) return;
    images.current.set(key, null);
    fetchStoryImage(address, key === "summary" ? null : key).then((b) => { images.current.set(key, b); });
  }, [own, key, address]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("textarea, input")) return; // typing feedback
      if (e.target instanceof HTMLElement && e.target.closest("button, a") && (e.key === " " || e.key === "Enter")) return;
      if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); go(1, "100% 50%"); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1, "0% 50%"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  // Tap vs hold on the slide.
  const down = useRef<{ timer: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    down.current = { timer: window.setTimeout(() => setHeld(true), HOLD_MS) };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (held) { setHeld(false); return; }
    if (PLAYS.has(id)) return; // cards you play move on once they're answered
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - box.left;
    go(x < box.width * 0.33 ? -1 : 1, `${Math.round(x)}px ${Math.round(e.clientY - box.top)}px`);
  };
  const onPointerCancel = () => {
    if (down.current) clearTimeout(down.current.timer);
    down.current = null;
    setHeld(false);
  };

  async function shareThis(which: string) {
    const card = which === "summary" ? null : which;
    const text = card ? cardShare(card as SlideId, stats, words.persona)?.post ?? words.shareLine : words.shareLine;
    setHeld(true); // keep the card still while the share sheet is open
    const r = await shareWrapped({ text, address, image: images.current.get(which) ?? null, card });
    setHeld(false);
    if (r === "shared") setToast("Shared. Thank you!");
    if (r !== "cancelled") report("share", address);
  }

  const share = {
    note,
    onShare: () => shareThis("summary"),
    onSave: async () => {
      let img = images.current.get("summary") ?? null;
      if (!img) { setNote("Getting your image ready…"); img = await fetchStoryImage(address); images.current.set("summary", img); }
      saveImage(img, address);
      setNote(img ? "Saved. Post it anywhere." : "Opened your image in a new tab.");
    },
    onCopy: async () => setNote((await copyWrappedLink(address)) ? "Link copied." : "Couldn't copy. Try again."),
    onReplay: () => { setIdx(0); setRun((n) => n + 1); },
    onRate: own ? () => setIdx(slides.indexOf("rate")) : undefined,
    onBack: () => setIdx(slides.indexOf("share")),
    onClose,
  };
  const onAnswered = useCallback(() => go(1), [go]);

  return (
    <div className={s.stage} style={{ ["--stage" as string]: `color-mix(in srgb, ${theme.bg} 38%, #07051c)` }}
      role="dialog" aria-modal="true" aria-label={`GoodDrops Wrapped ${stats.year}`}>
      <button type="button" className={`${s.nav} ${s.navPrev}`} onClick={() => go(-1, "0% 50%")} disabled={idx === 0} aria-label="Previous">
        <Chevron dir="left" />
      </button>
      <div className={s.frame} style={{ ...themeStyle(theme), background: under.current }}
        onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onPointerLeave={onPointerCancel}
        onContextMenu={(e) => e.preventDefault()}>
        <div key={`${id}-${run}`} className={s.wave} style={{ position: "absolute", inset: 0, background: theme.bg, ["--o" as string]: origin.current }}>
          <Slide id={id} stats={stats} words={words} address={address} own={own} share={share} onAnswered={onAnswered} />
        </div>
        <div className={s.bars} aria-hidden>
          {slides.map((sid, i) => (
            <div key={sid} className={s.bar}>
              <div className={s.barFill} ref={i === idx ? fill : undefined} style={{ ["--p" as string]: i < idx ? 1 : 0 }} />
            </div>
          ))}
        </div>
        <div className={s.top} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          <div className={s.brand}><span className={s.brandMark}><i /></span>Wrapped {stats.year}</div>
          <div className={s.topRight}>
            {own && id !== "share" && id !== "rate" && id !== "cashout" && (
              <button type="button" className={s.shareBtn} onClick={() => shareThis(key)} aria-label="Share this card">
                <ShareIcon /> Share
              </button>
            )}
            <button type="button" className={s.iconBtn} onClick={music.toggle}
              aria-label={music.muted ? "Turn music on" : "Turn music off"} aria-pressed={!music.muted}>
              <SoundIcon off={music.muted} />
            </button>
            <button type="button" className={s.iconBtn} onClick={onClose} aria-label="Close">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
        {toast && <div className={s.toast} role="status">{toast}</div>}
        {held && <div className={s.paused}>Paused</div>}
      </div>
      <button type="button" className={`${s.nav} ${s.navNext}`} onClick={() => go(1, "100% 50%")} disabled={last || PLAYS.has(id)} aria-label="Next">
        <Chevron dir="right" />
      </button>
      {/* A phone on its side has no room for a story card: ask for upright. */}
      <div className={s.rotate}>
        <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden className={s.rotateIcon}>
          <rect x="20" y="6" width="24" height="44" rx="5" stroke="#fff" strokeWidth="3.2" />
          <rect x="27" y="42" width="10" height="3" rx="1.5" fill="#C6F432" />
          <path d="M10 40a24 24 0 0 0 14 17" stroke="#C6F432" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M21 52l4 5.5-6.5 2" stroke="#C6F432" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className={s.rotateTitle}>Turn your phone upright</p>
        <p className={s.rotateSub}>Your Wrapped is made for a tall screen.</p>
        <button type="button" className={s.rotateClose} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function SoundIcon({ off }: { off: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" strokeWidth="1.6" />
      {off
        ? <path d="M16 9.5l5 5M21 9.5l-5 5" />
        : <path d="M16 9a4.2 4.2 0 0 1 0 6M18.6 6.4a8 8 0 0 1 0 11.2" />}
    </svg>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

/** Fire-and-forget count for /admin/wrapped. `once` keeps it to one per visit. */
function report(kind: "open" | "view" | "finish" | "share", address: string, once?: string) {
  try {
    if (once) {
      const k = `gd_wrapped_seen:${once}`;
      if (sessionStorage.getItem(k)) return;
      sessionStorage.setItem(k, "1");
    }
  } catch { /* private mode: count anyway */ }
  fetch("/api/wrapped/event", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, address }),
    keepalive: true,
  }).catch(() => {});
}
