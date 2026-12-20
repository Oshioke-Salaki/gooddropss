"use client";
// "Your hunt streak paid off": shown once, the next time a paid player opens the
// app after a Monday payout. It celebrates the reward and points at this week's
// streak, so being active keeps paying. Nothing shows for anyone not paid.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";
import { useEscapeLayer, useFocusReturn, useScrollLock } from "@/components/ui/layers";
import { STREAK_DAYS_NEEDED } from "@/lib/huntStreak";
import { nextStreakWeek, rewardToShow, type StreakReward } from "@/lib/streakReward";
import { track } from "@/lib/analytics";
import s from "./streakReward.module.css";

const SEEN_KEY = "gd_streak_seen_week";
const seenWeek = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
const markSeen = (week: number) => { try { localStorage.setItem(SEEN_KEY, String(Math.max(week, seenWeek()))); } catch {} };
const otherDialogOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');
const onboarded = () => { try { return localStorage.getItem("gd_onboarded") === "1"; } catch { return true; } };

export function StreakRewardPrompt({ hidden }: { hidden?: boolean }) {
  const { address, isConnected } = useAccount();
  const router = useRouter();
  const [reward, setReward] = useState<StreakReward | null>(null);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // Ask once per wallet whether there's a payout this phone hasn't shown.
  useEffect(() => {
    setReward(null);
    if (!isConnected || !address) return;
    let gone = false;
    fetch(`/api/comp/streak/reward?address=${address}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!gone && d?.rewards) setReward(rewardToShow(d.rewards, seenWeek())); })
      .catch(() => {});
    return () => { gone = true; };
  }, [address, isConnected]);

  // Then wait for a quiet moment: past onboarding, nothing else on top.
  useEffect(() => {
    if (!reward || open || hidden) return;
    let quiet = 0;
    const t = setInterval(() => {
      quiet = otherDialogOpen() || !onboarded() ? 0 : quiet + 1;
      if (quiet >= 4 && !otherDialogOpen()) {
        clearInterval(t);
        setOpen(true);
        track("streak_reward_shown", { week: reward.week, g: reward.g });
      }
    }, 500);
    return () => clearInterval(t);
  }, [reward, open, hidden]);

  const close = () => {
    if (reward) markSeen(reward.week);
    setLeaving(true);
    setTimeout(() => { setOpen(false); setLeaving(false); setReward(null); }, 220);
  };
  const seeStreak = () => {
    if (reward) markSeen(reward.week);
    track("streak_reward_opened", { week: reward?.week });
    router.push("/competition#hunt-streak");
  };

  useEscapeLayer(open, close);
  useScrollLock(open);
  useFocusReturn(open, cardRef);

  if (!open || hidden || !reward) return null;
  return createPortal(<StreakRewardCard reward={reward} leaving={leaving} cardRef={cardRef} onClose={close} onSee={seeStreak} />, document.body);
}

/** The card itself, kept apart from when it shows. */
export function StreakRewardCard({ reward, leaving, cardRef, onClose: close, onSee: seeStreak }: {
  reward: StreakReward; leaving?: boolean; cardRef?: React.Ref<HTMLDivElement>; onClose: () => void; onSee: () => void;
}) {
  const next = nextStreakWeek(reward.week);
  const days = Math.min(7, Math.max(reward.days, 0));

  return (
    <div className={`${s.layer} ${leaving ? s.leaving : ""}`}>
      <div className={s.backdrop} onClick={close} />
      <div ref={cardRef} tabIndex={-1} className={s.card} role="dialog" aria-modal="true" aria-labelledby="streak-reward-title">
        <div className={s.art}>
          <div className={s.rays} aria-hidden />
          <p className={s.tag}>Hunt streak · {reward.label}</p>
          <p className={s.amount}>+{reward.g.toLocaleString("en-US")}<small>G$</small></p>
          <div className={s.week} aria-label={`You found drops on ${days} of 7 days`}>
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} className={i < days ? s.on : undefined} style={{ animationDelay: `${380 + i * 70}ms` }} />
            ))}
          </div>
          <p className={s.days}>{days} of 7 days hunted</p>
        </div>

        <div className={s.body}>
          <h2 id="streak-reward-title" className={s.title}>Your streak paid off</h2>
          <p className={s.text}>
            You found drops on {days} different days last week, so {reward.g.toLocaleString("en-US")} G$ is now in your GoodDrops wallet.
            This is your reward for staying active.
          </p>
          <div className={s.keep}>
            <p className={s.keepTitle}>Keep it up</p>
            <p className={s.keepText}>
              {next
                ? <>Find drops on {STREAK_DAYS_NEEDED} different days this week ({next.label}) and get paid again on {next.paid}.</>
                : <>Streak rewards are paid every Monday for every week you find drops on {STREAK_DAYS_NEEDED} different days.</>}
              {next && " Streak rewards are paid every Monday."}
            </p>
          </div>
          <button type="button" className={s.primary} onClick={close}>Keep hunting</button>
          <button type="button" className={s.secondary} onClick={seeStreak}>See this week&apos;s streak</button>
        </div>

        <button type="button" className={s.close} onClick={close} aria-label="Close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </div>
  );
}
