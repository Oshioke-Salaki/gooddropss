"use client";
import { useMemo } from "react";
import { AlertCircle, Check, Clock, Landmark, Wallet } from "lucide-react";
import { Celebration } from "@/components/Celebration";
import { useCountUp } from "@/hooks/useCountUp";
import { formatNaira } from "@/lib/goodcash";
import { topUpStage, type TopUpView } from "@/lib/topup";

const BTN = "shrink-0 w-full h-12 rounded-full bg-brand text-white text-[15px]/none flex items-center justify-center gap-2 cursor-pointer hover:bg-brand/90 transition-[transform,background-color] duration-150 active:scale-[0.98]";
const BTN_SOFT = "shrink-0 w-full h-12 rounded-full bg-surface text-heading text-[15px]/none flex items-center justify-center gap-2 cursor-pointer hover:bg-[#ECECEC] transition-[transform,background-color] duration-150 active:scale-[0.98]";

/**
 * One top-up from transfer to wallet: three steps joined by a line that fills
 * as each is reached, then a celebration with the G$ counting up when it lands.
 * A failed or closed one gets a calm explanation and a way to start again.
 */
export function TopUpTracker({ topUp, expectedG, onDone, onAgain, onReopen }: {
  topUp: TopUpView;
  /** About how much G$ the quote said, for the count-up when it lands. */
  expectedG: number | null;
  onDone: () => void;
  onAgain: () => void;
  /** Back to GoodCash's page to finish paying (only while waiting for the transfer). */
  onReopen?: () => void;
}) {
  const stage = topUpStage(topUp.status);
  const delivered = topUp.status === "delivered";
  const counted = useCountUp(expectedG ?? 0, delivered && !!expectedG, 1100);

  if (topUp.status === "failed" || topUp.status === "expired") {
    const closed = topUp.status === "expired";
    return (
      <div className="flex flex-col items-center text-center gap-5 py-2" role="status">
        <span className="w-12 h-12 rounded-full bg-surface text-heading flex items-center justify-center"><AlertCircle className="w-6 h-6" /></span>
        <div className="flex flex-col gap-2">
          <p className="text-base/[120%] text-heading">{closed ? "This top-up closed" : "This top-up didn't go through"}</p>
          <p className="text-sm/[150%] text-nav-muted max-w-[320px]">
            {closed
              ? "No money arrived before it closed, so nothing was taken. You can start a new one any time."
              : "If money left your bank, GoodCash sends it back to the same account. Nothing was added to your wallet."}
          </p>
        </div>
        <div className="w-full flex flex-col gap-2">
          <button className={BTN} onClick={onAgain}>Start a new top-up</button>
          <button className={BTN_SOFT} onClick={onDone}>Close</button>
        </div>
      </div>
    );
  }

  const steps = [
    { icon: Landmark, label: `Send ${formatNaira(topUp.amountNaira)} from your bank`, live: "Waiting for your transfer" },
    { icon: Clock, label: "Naira received", live: "Turning it into G$" },
    { icon: Wallet, label: "G$ in your wallet", live: "Arriving in your wallet" },
  ];

  return (
    <div className="flex flex-col gap-6" role="status" aria-live="polite">
      <Celebration active={delivered} />
      <Hero delivered={delivered} counted={counted} expectedG={expectedG} naira={topUp.amountNaira} stage={stage} />

      <ol className="relative flex flex-col gap-5 px-1">
        {/* The line behind the dots fills to the step reached. */}
        <span aria-hidden className="absolute left-4.25 top-3 bottom-3 w-0.5 -translate-x-1/2 rounded-full bg-line overflow-hidden">
          <span className="block w-full bg-brand transition-[height] duration-700 ease-out" style={{ height: `${delivered ? 100 : stage * 50}%` }} />
        </span>
        {steps.map((s, i) => {
          const done = i < stage || delivered;
          const live = i === stage && !delivered;
          const Icon = s.icon;
          return (
            <li key={s.label} className="relative flex items-center gap-3.5">
              <span className={`w-6.5 h-6.5 rounded-full flex items-center justify-center shrink-0 transition-colors duration-300
                ${done ? "bg-brand text-white" : live ? "bg-brand-soft text-brand tu-breathe" : "bg-surface text-nav-muted"}`}>
                {done ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : <Icon className="w-3.5 h-3.5" />}
              </span>
              <span className="min-w-0 flex flex-col gap-1">
                <span className={`text-[15px]/[125%] ${done || live ? "text-heading" : "text-nav-muted"}`}>{s.label}</span>
                {live && <span className="text-xs/none text-brand tu-rise">{s.live}…</span>}
              </span>
            </li>
          );
        })}
      </ol>

      {delivered ? (
        <button className={BTN} onClick={onDone}>Done</button>
      ) : stage === 0 ? (
        <div className="flex flex-col gap-2">
          {onReopen && <button className={BTN} onClick={onReopen}>Finish paying</button>}
          <p className="text-xs/[150%] text-nav-muted text-center">
            Already sent it? You can close this. Your G$ arrives on its own and you&apos;ll see it here.
          </p>
        </div>
      ) : (
        <p className="text-xs/[150%] text-nav-muted text-center -mt-1">Usually under a minute. You can close this, it keeps going.</p>
      )}
    </div>
  );
}

function Hero({ delivered, counted, expectedG, naira, stage }: { delivered: boolean; counted: number; expectedG: number | null; naira: number; stage: number }) {
  // A few coins drop into the wallet once, when the G$ lands.
  const coins = useMemo(() => Array.from({ length: 7 }, (_, i) => ({ x: `${(i - 3) * 14}px`, r: `${(i % 2 ? 1 : -1) * (20 + i * 9)}deg`, d: `${i * 70}ms` })), []);
  return (
    <div className="flex flex-col items-center text-center gap-3 pt-1">
      <span className="relative w-14 h-14">
        {delivered && coins.map((c, i) => (
          <span key={i} aria-hidden className="tu-coin absolute left-1/2 top-1/2 -ml-2 -mt-2 w-4 h-4 rounded-full bg-[#FFC83D] border border-[#E0A100]"
            style={{ "--x": c.x, "--r": c.r, animationDelay: c.d } as React.CSSProperties} />
        ))}
        <span className={`absolute inset-0 rounded-full flex items-center justify-center transition-colors duration-500 ${delivered ? "bg-brand text-white success-pop" : "bg-brand-soft text-brand"}`}>
          {delivered ? <Check className="w-7 h-7" strokeWidth={2.25} /> : <Wallet className="w-6 h-6" />}
        </span>
      </span>
      {delivered ? (
        expectedG ? (
          <>
            <span className="text-[32px]/none tracking-[-0.02em] text-heading tabular-nums">
              +{Math.round(counted).toLocaleString("en-US")} <span className="text-lg text-nav-muted">G$</span>
            </span>
            <span className="text-sm/[145%] text-nav-muted">about this much was added to your wallet</span>
          </>
        ) : (
          <>
            <span className="text-[26px]/none tracking-[-0.02em] text-heading">Money added</span>
            <span className="text-sm/[145%] text-nav-muted">{formatNaira(naira)} is now G$ in your wallet</span>
          </>
        )
      ) : (
        <>
          <span className="text-[30px]/none tracking-[-0.02em] text-heading tabular-nums">{formatNaira(naira)}</span>
          <span className="text-sm/[145%] text-nav-muted">{stage === 0 ? "Waiting for your bank transfer" : "Received. Your G$ is on its way"}</span>
        </>
      )}
    </div>
  );
}
