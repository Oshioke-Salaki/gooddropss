"use client";
// "Your prize is in your wallet": shown once, the next time a points race winner
// opens the app after their prize is paid. Their place, the amount, and, for
// players in Nigeria, that GoodCash turns it into naira. One button: Done.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAccount } from "wagmi";
import { useEscapeLayer, useFocusReturn, useScrollLock } from "@/components/ui/layers";
import { ordinal, prizeToShow, type CompPrize } from "@/lib/compPrize";
import { PrizeMedal } from "./PrizeMedal";
import { getWithdrawAvailability } from "@/lib/withdrawInfo";
import { track } from "@/lib/analytics";
import s from "./streakReward.module.css";
import m from "./prizeReward.module.css";

const SEEN_KEY = "gd_prize_seen";
const seenRaces = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
};
const markSeen = (race: string) => { try { localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...seenRaces(), race])].slice(-20))); } catch {} };
const otherDialogOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');
const onboarded = () => { try { return localStorage.getItem("gd_onboarded") === "1"; } catch { return true; } };

export function PrizeRewardPrompt({ hidden }: { hidden?: boolean }) {
  const { address, isConnected } = useAccount();
  const [prize, setPrize] = useState<CompPrize | null>(null);
  const [naira, setNaira] = useState(false);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // Ask once per wallet whether there's a prize this phone hasn't shown.
  useEffect(() => {
    setPrize(null);
    if (!isConnected || !address) return;
    let gone = false;
    fetch(`/api/comp/prize?address=${address}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!gone && d?.prizes) setPrize(prizeToShow(d.prizes, seenRaces())); })
      .catch(() => {});
    return () => { gone = true; };
  }, [address, isConnected]);

  // The GoodCash line only for players who can actually use it right now.
  useEffect(() => {
    if (!prize) return;
    let gone = false;
    getWithdrawAvailability().then((w) => { if (!gone) setNaira(w.inNigeria && w.enabled && !w.paused); });
    return () => { gone = true; };
  }, [prize]);

  // Then wait for a quiet moment: past onboarding, nothing else on top.
  useEffect(() => {
    if (!prize || open || hidden) return;
    let quiet = 0;
    const t = setInterval(() => {
      quiet = otherDialogOpen() || !onboarded() ? 0 : quiet + 1;
      if (quiet >= 3 && !otherDialogOpen()) { // a beat before the streak card, which then waits its turn
        clearInterval(t);
        setOpen(true);
        track("comp_prize_shown", { race: prize.race, rank: prize.rank, g: prize.g });
      }
    }, 500);
    return () => clearInterval(t);
  }, [prize, open, hidden]);

  const close = () => {
    if (prize) markSeen(prize.race);
    setLeaving(true);
    setTimeout(() => { setOpen(false); setLeaving(false); setPrize(null); }, 220);
  };

  useEscapeLayer(open, close);
  useScrollLock(open);
  useFocusReturn(open, cardRef);

  if (!open || hidden || !prize) return null;
  return createPortal(<PrizeRewardCard prize={prize} naira={naira} leaving={leaving} cardRef={cardRef} onClose={close} />, document.body);
}

/** The card itself, kept apart from when it shows. */
export function PrizeRewardCard({ prize, naira, leaving, cardRef, onClose: close }: {
  prize: CompPrize; naira: boolean; leaving?: boolean; cardRef?: React.Ref<HTMLDivElement>; onClose: () => void;
}) {
  const place = ordinal(prize.rank);
  const g = prize.g.toLocaleString("en-US");

  return (
    <div className={`${s.layer} ${leaving ? s.leaving : ""}`}>
      <div className={s.backdrop} onClick={close} />
      <div ref={cardRef} tabIndex={-1} className={s.card} role="dialog" aria-modal="true" aria-labelledby="prize-reward-title">
        <div className={s.art}>
          <div className={s.rays} aria-hidden />
          <p className={s.tag}>{prize.label}</p>
          <PrizeMedal rank={prize.rank} className={m.medal} />
          <p className={`${s.amount} ${m.amount}`}>+{g}<small>G$</small></p>
        </div>

        <div className={s.body}>
          <h2 id="prize-reward-title" className={`${s.title} ${m.title}`}>Congratulations!</h2>
          <p className={`${s.text} ${m.say}`}>You finished {place} in {prize.label.toLowerCase()}, and your {g}{"\u00a0"}G$ prize is in your GoodDrops wallet.</p>
          {naira && (
            <div className={s.keep}>
              <p className={s.keepTitle}>Want it in naira?</p>
              <p className={s.keepText}>You can withdraw to your bank instantly with GoodCash, right from your wallet.</p>
            </div>
          )}
          <button type="button" className={s.primary} onClick={close}>Done</button>
        </div>

        <button type="button" className={s.close} onClick={close} aria-label="Close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </div>
  );
}
