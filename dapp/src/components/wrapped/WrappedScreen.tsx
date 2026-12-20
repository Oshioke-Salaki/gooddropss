"use client";
// Loads a person's Wrapped and plays it. Also the waiting, empty, signed-out
// and error screens, drawn in the same frame so nothing jumps.
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import type { WrappedStats } from "@/lib/wrapped/stats";
import { WRAPPED_YEAR } from "@/lib/wrapped/stats";
import type { WrappedWords } from "@/lib/wrapped/copy";
import { useEscapeLayer, useScrollLock } from "@/components/ui/layers";
import { useProfile } from "@/hooks/useProfile";
import { kitLayers, parseKitId } from "@/lib/avatarKit";
import { fetchWrapped } from "@/lib/wrapped/client";
import { WrappedStory } from "./WrappedStory";
import { THEMES, themeStyle } from "./WrappedSlides";
import s from "./wrapped.module.css";

type State =
  | { kind: "loading" }
  | { kind: "ready"; stats: WrappedStats; words: WrappedWords }
  | { kind: "empty" }
  | { kind: "error" };

const WAITING = [
  "Counting your drops…",
  "Measuring every walk…",
  "Checking the late-night hunts…",
  "Writing your story…",
];

export function WrappedScreen({ address, own, onClose }: { address: string; own: boolean; onClose: () => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const profile = useProfile(address);

  // Fetch the avatar's pictures while the numbers load, so the first card
  // opens with the face already there (both the big and the small set).
  useEffect(() => {
    const kit = parseKitId(profile?.avatar);
    if (!kit) return;
    for (const src of [...kitLayers(kit, 200), ...kitLayers(kit, 48)]) new Image().src = src;
  }, [profile?.avatar]);

  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    fetchWrapped(address).then((r) => { if (live) setState(r); });
    return () => { live = false; };
  }, [address, attempt]);

  if (state.kind === "ready") {
    return <WrappedStory stats={state.stats} words={state.words} address={address.toLowerCase()} own={own} onClose={onClose} />;
  }
  if (state.kind === "loading") return <Waiting onClose={onClose} />;
  if (state.kind === "empty") {
    return (
      <WrappedFrame onClose={onClose}>
        <img src="/treasure-chest-lg.png" alt="" style={{ width: "calc(var(--u) * 34)" }} />
        <h1 className={s.centerTitle}>{own ? "Your story starts with one drop." : "Nothing to wrap yet."}</h1>
        <p className={s.centerText}>
          {own
            ? `Find a drop, hide one or pay at a GoodSpot, and your ${WRAPPED_YEAR} Wrapped fills itself in.`
            : `This hunter has no finds, hides or shop visits in ${WRAPPED_YEAR} yet.`}
        </p>
        <Link href="/" className={`${s.btn} ${s.btnMain} ${s.centerBtn}`}>Go hunting</Link>
      </WrappedFrame>
    );
  }
  return (
    <WrappedFrame onClose={onClose}>
      <h1 className={s.centerTitle}>We couldn&apos;t load this year.</h1>
      <p className={s.centerText}>Check your connection and try again.</p>
      <button type="button" className={`${s.btn} ${s.btnMain} ${s.centerBtn}`} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
    </WrappedFrame>
  );
}

function Waiting({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, WAITING.length - 1)), 2600);
    return () => clearInterval(t);
  }, []);
  return (
    <WrappedFrame onClose={onClose}>
      <img src="/treasure-chest-lg.png" alt="" className={s.bob} />
      <h1 className={s.centerTitle}>Your {WRAPPED_YEAR} Wrapped</h1>
      <p className={s.centerText} role="status" aria-live="polite">{WAITING[i]}</p>
    </WrappedFrame>
  );
}

/** The story frame with only a close button: for every screen that isn't a slide. */
export function WrappedFrame({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useScrollLock(true);
  useEscapeLayer(true, onClose);
  const theme = THEMES.intro;
  return (
    <div className={s.stage} style={{ ["--stage" as string]: "#07051c" }} role="dialog" aria-modal="true" aria-label={`GoodDrops Wrapped ${WRAPPED_YEAR}`}>
      <div className={s.frame} style={{ ...themeStyle(theme), background: theme.bg }}>
        <div className={s.top}>
          <div className={s.brand}><span className={s.brandMark}><i /></span>Wrapped {WRAPPED_YEAR}</div>
          <button type="button" className={s.iconBtn} onClick={onClose} aria-label="Close">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className={s.center}>{children}</div>
      </div>
    </div>
  );
}
