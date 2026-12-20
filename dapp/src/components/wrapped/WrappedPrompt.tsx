"use client";
// "Your Wrapped is ready": a one-time popup on the map. Close it or open it and
// it never comes back; the wallet panel and the profile keep a way in.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";
import { useEscapeLayer, useFocusReturn, useScrollLock } from "@/components/ui/layers";
import { WRAPPED_YEAR } from "@/lib/wrapped/stats";
import { markPromptSeen, promptSeen, wrappedSeason } from "@/lib/wrapped/promo";
import { prefetchWrapped } from "@/lib/wrapped/client";
import { track } from "@/lib/analytics";
import s from "./prompt.module.css";

const otherDialogOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');
const onboarded = () => { try { return localStorage.getItem("gd_onboarded") === "1"; } catch { return true; } };

export function WrappedPrompt({ hidden }: { hidden?: boolean }) {
  const { address, isConnected } = useAccount();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // Wait for a quiet moment: signed in, past onboarding, nothing else on top.
  useEffect(() => {
    if (open || hidden || !isConnected || !address) return;
    if (!wrappedSeason(Date.now()) || promptSeen()) return;
    let quiet = 0;
    const t = setInterval(() => {
      quiet = otherDialogOpen() || !onboarded() ? 0 : quiet + 1;
      if (quiet >= 3) {
        clearInterval(t);
        setOpen(true);
        track("wrapped_prompt_shown");
        prefetchWrapped(address); // most people tap straight through: have it ready

      }
    }, 500);
    return () => clearInterval(t);
  }, [open, hidden, isConnected, address]);

  const close = () => {
    markPromptSeen();
    setLeaving(true);
    setTimeout(() => { setOpen(false); setLeaving(false); }, 220);
  };
  const go = () => {
    markPromptSeen();
    track("wrapped_opened", { from: "prompt" });
    router.push("/wrapped");
  };

  useEscapeLayer(open, close);
  useScrollLock(open);
  useFocusReturn(open, cardRef);

  if (!open || hidden) return null;

  return createPortal(
    <div className={`${s.layer} ${leaving ? s.leaving : ""}`}>
      <div className={s.backdrop} onClick={close} />
      <div ref={cardRef} tabIndex={-1} className={s.card} role="dialog" aria-modal="true" aria-labelledby="wrapped-prompt-title">
        <div className={s.art} aria-hidden>
          <div className={s.rays} />
          <span className={`${s.dot} ${s.d1}`} /><span className={`${s.dot} ${s.d2}`} />
          <span className={`${s.dot} ${s.d3}`} /><span className={`${s.dot} ${s.d4}`} />
          <div className={s.fan}>
            {/* Three little story cards: your hour, your count, your route. */}
            <div className={`${s.mini} ${s.m1}`}>
              <Bars />
              <span className={s.miniKick}>Your hour</span>
              <svg viewBox="0 0 60 60" className={s.miniArt}>
                <circle cx="30" cy="30" r="22" fill="none" stroke="#160F3A" strokeWidth="3" />
                <circle cx="30" cy="30" r="3.5" fill="#160F3A" />
                <path d="M30 30L30 14M30 30L41 37" stroke="#160F3A" strokeWidth="3.4" strokeLinecap="round" />
                <circle cx="30" cy="12" r="2" fill="#FFE14D" />
              </svg>
            </div>
            <div className={`${s.mini} ${s.m3}`}>
              <Bars light />
              <span className={s.miniKick}>You covered</span>
              <svg viewBox="0 0 60 60" className={s.miniArt}>
                <path d="M8 52C18 44 12 34 24 32S30 18 40 18 46 8 52 8" fill="none" stroke="#5CF2B4" strokeWidth="3.4" strokeLinecap="round" strokeDasharray="1 6.5" />
                <circle cx="8" cy="52" r="4" fill="#fff" />
                <circle cx="52" cy="8" r="5" fill="#C6F432" />
              </svg>
            </div>
            <div className={`${s.mini} ${s.m2}`}>
              <Bars />
              <span className={s.miniKick}>This year you found</span>
              <span className={s.miniBig}>?</span>
              <span className={s.miniUnit}>drops</span>
              <img src="/treasure-chest-lg.png" alt="" className={s.miniChest} draggable={false} />
            </div>
          </div>
        </div>

        <div className={s.body}>
          <p className={s.kicker}>GoodDrops Wrapped {WRAPPED_YEAR}</p>
          <h2 id="wrapped-prompt-title" className={s.title}>Your Wrapped is ready</h2>
          <p className={s.text}>
            Your year in drops: the finds, the distance, the late nights and the moments you forgot. It takes a minute.
          </p>
          <button type="button" className={s.primary} onClick={go}>
            Take a look
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
          <button type="button" className={s.secondary} onClick={close}>Not now</button>
          <p className={s.note}>It stays in your wallet until 31 January.</p>
        </div>

        <button type="button" className={s.close} onClick={close} aria-label="Close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </div>,
    document.body,
  );
}

function Bars({ light }: { light?: boolean }) {
  return (
    <span className={s.bars} style={{ color: light ? "#fff" : "#160F3A" }}>
      <i className={s.barOn} /><i /><i /><i />
    </span>
  );
}
