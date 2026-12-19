"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, Loader2, Lock, RotateCw, X } from "lucide-react";
import { useSheetDrag } from "@/hooks/useSheetDrag";
import { useTopUp } from "@/hooks/useTopUp";
import { BigAmountInput } from "@/components/ui/BigAmountInput";
import { useEscapeLayer, useFocusReturn } from "@/components/ui/layers";
import { Notice } from "@/components/cashout/CashOutPanel";
import { TopUpQuoteCard } from "@/components/topup/TopUpQuoteCard";
import { TopUpTracker } from "@/components/topup/TopUpTracker";
import { RecentTopUps } from "@/components/topup/RecentTopUps";
import { track } from "@/lib/analytics";
import { formatNaira } from "@/lib/goodcash";
import {
  amountProblem, cleanDollars, cleanNaira, dollarProblem, dollarsForNaira, formatAsset, groupDollars, keyMode,
  nairaForDollars, parseTopUpQuote, topUpKey, validNaira,
  type TopUpQuote, type TopUpUnit, type TopUpView,
} from "@/lib/topup";

const BTN = "shrink-0 w-full h-12 rounded-full bg-brand text-white text-[15px]/none flex items-center justify-center gap-2 cursor-pointer hover:bg-brand/90 transition-[transform,background-color] duration-150 active:scale-[0.98] disabled:bg-[#A4A4A4] disabled:cursor-not-allowed disabled:active:scale-100";
/** Ask for a fresh price this often while they look at it (GoodCash's hold for about 30 s). */
const REFRESH_MS = 25_000;
const LAST_KEY = "gd:topup:last";
const UNIT_KEY = "gd:topup:unit";

const groupDigits = (v: string) => v.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * Add money: naira from the person's own bank becomes G$ in this wallet.
 * Amount with a live price and every fee → GoodCash's own payment page inside
 * this sheet (bank transfer and ID details are typed there, never here) →
 * our tracker until the G$ lands. Nothing to connect, nothing to confirm in a
 * wallet: GoodCash sends the G$ straight to the address they're signed in with.
 */
export function TopUpPanel({ address, available = true, onClose }: {
  address: `0x${string}`;
  /** False outside Nigeria: payments come from Nigerian bank accounts. */
  available?: boolean;
  onClose: () => void;
}) {
  const flow = useTopUp(address);
  const { phase } = flow;
  const paying = phase.kind === "opening" || phase.kind === "paying";
  const following = phase.kind === "tracking";
  const { sheetRef, sheetStyle, handleProps } = useSheetDrag({ onDismiss: () => { if (!paying) onClose(); } });
  useEscapeLayer(true, () => { if (!paying) onClose(); });
  useFocusReturn(true, sheetRef);

  const key = topUpKey();
  const testMode = !!key && keyMode(key) === "test";

  // ── Amount and live price ───────────────────────────────────────────────────
  // What they typed, in `unit`. Dollars become naira at GoodCash's own rate:
  // GoodCash takes naira only, so the naira is always what they pay.
  const [input, setInput] = useState("");
  const [unitPref, setUnitPref] = useState<TopUpUnit>("ngn");
  const [usdRate, setUsdRate] = useState<number | null>(null);
  useEffect(() => {
    try {
      const u = localStorage.getItem(UNIT_KEY) === "usd" ? "usd" : "ngn";
      setUnitPref(u);
      if (u === "ngn") setInput(cleanNaira(localStorage.getItem(LAST_KEY) ?? ""));
    } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    fetch("/api/topup/rate").then((r) => (r.ok ? r.json() : null)).then((d) => {
      const n = Number(d?.nairaPerDollar);
      if (!cancelled && n > 0) setUsdRate(n);
    }).catch(() => { /* dollars stay hidden */ });
    return () => { cancelled = true; };
  }, [available]);
  // Dollars only with today's rate; without it, naira, whatever they chose.
  const unit: TopUpUnit = unitPref === "usd" && usdRate ? "usd" : "ngn";
  // Switching units only changes how the same money is shown: while they haven't
  // edited the converted figure, keep the exact naira they started from (dollars
  // are rounded to the cent, so ₦50,000 → $33.64 must not come back as ₦49,994).
  const [carry, setCarry] = useState<{ shown: string; naira: number } | null>(null);
  const carried = carry && carry.shown === input && unit === "usd" ? carry.naira : null;
  const naira = carried ?? (unit === "usd" ? nairaForDollars(Number(input || 0), usdRate) : Number(input || 0));
  const problem = unit === "usd" && usdRate ? dollarProblem(naira, usdRate) : amountProblem(naira);
  const switchUnit = (next: TopUpUnit) => {
    if (next === unit || !usdRate) return;
    // Same money, shown the other way.
    const shown = next === "usd" ? dollarsForNaira(naira, usdRate) : naira ? String(naira) : "";
    setInput(shown);
    setCarry(next === "usd" && naira ? { shown, naira } : null);
    setUnitPref(next);
    try { localStorage.setItem(UNIT_KEY, next); } catch { /* private mode */ }
    track("topup_unit", { unit: next });
  };
  const [quote, setQuote] = useState<TopUpQuote | null>(null);
  const [quoteErr, setQuoteErr] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [tick, setTick] = useState(0);
  // The price they saw when they continued, for the count-up when it lands.
  const [expectedG, setExpectedG] = useState<number | null>(null);

  useEffect(() => {
    if (phase.kind !== "idle" || !available) return;
    const t = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, [phase.kind, available]);

  useEffect(() => {
    setQuoteErr("");
    if (!available || !validNaira(naira)) { setQuote(null); setQuoting(false); return; }
    let cancelled = false;
    setQuoting(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/topup/quote?amountNaira=${naira}`, { cache: "no-store" });
        const d = await r.json().catch(() => null);
        if (cancelled) return;
        const q = r.ok ? parseTopUpQuote(d) : null;
        if (q) setQuote(q);
        else { setQuote(null); setQuoteErr((d as { error?: string } | null)?.error ?? "Couldn't get today's price. Try again in a moment."); }
      } catch {
        if (!cancelled) { setQuote(null); setQuoteErr("You seem to be offline. Check your connection and try again."); }
      } finally {
        if (!cancelled) setQuoting(false);
      }
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [naira, available, tick]);

  // ── History, and a top-up still under way from earlier ─────────────────────
  const [recent, setRecent] = useState<TopUpView[] | null>(null);
  useEffect(() => {
    track("topup_sheet_opened");
    if (!available) return;
    void flow.resume().then((list) => setRecent(list));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, available]);

  // ── Paying: GoodCash's page lives in this box ───────────────────────────────
  const hostRef = useRef<HTMLDivElement>(null);
  const [payAmount, setPayAmount] = useState(0);
  const startPaying = (amount: number) => {
    if (!hostRef.current) return;
    setPayAmount(amount);
    setExpectedG(quote && quote.amountNaira === amount ? quote.youGet.amount : null);
    try { localStorage.setItem(LAST_KEY, String(amount)); } catch { /* private mode */ }
    void flow.open(hostRef.current, amount, "g");
  };

  const startOver = () => {
    flow.reset();
    setExpectedG(null);
    setTick((n) => n + 1);
    void fetch(`/api/topup?wallet=${address}`).then((r) => r.json()).then((d) => setRecent(d.data ?? null)).catch(() => {});
  };

  const title = following
    ? phase.topUp.status === "delivered" ? "Money added" : "Adding money"
    : paying ? "Pay with your bank" : "Add money";
  const canGoBack = paying;

  return (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label="Add money"
      tabIndex={-1}
      className="outline-none bg-white rounded-t-3xl lg:rounded-3xl p-6 flex flex-col gap-y-5 font-sans
        max-h-[92dvh] overflow-y-auto lg:max-h-[calc(100dvh-var(--spacing-nav)-32px)] panel-in-lg"
      style={{ boxShadow: "0px 0px 12px 0px #0000000A", paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))", ...sheetStyle }}
    >
      <div {...handleProps}>
        <span aria-hidden className="lg:hidden block w-9 h-1 mx-auto -mt-2 mb-4 rounded-full bg-line" />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {canGoBack && (
              <button type="button" onClick={() => { track("topup_back"); flow.reset(); }} aria-label="Back"
                className="p-1.5 -ml-1 text-black rounded-full bg-surface cursor-pointer hover:opacity-80 transition-opacity">
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <h2 className="text-base/[100%] text-heading truncate">{title}</h2>
            {testMode && <span className="shrink-0 py-1 px-2.5 rounded-full bg-streak-bg text-streak text-xs/none">Test mode</span>}
          </div>
          <button onClick={onClose} aria-label="Close"
            className="p-1.5 text-black rounded-full bg-surface cursor-pointer hover:bg-[#ECECEC] transition-[transform,background-color] duration-150 active:scale-[0.94]">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {!available ? (
        <Notice title="Nigerian bank accounts only" body="Adding money with naira works from a Nigerian bank account. You can still win G$ by hunting drops." />
      ) : following ? (
        <TopUpTracker
          topUp={phase.topUp}
          expectedG={expectedG}
          onDone={onClose}
          onAgain={startOver}
          onReopen={phase.topUp.status === "awaiting_payment" ? () => startPaying(phase.topUp.amountNaira) : undefined}
        />
      ) : phase.kind === "error" ? (
        <div className="flex flex-col items-center text-center gap-5 py-2" role="alert">
          <span className="w-12 h-12 rounded-full bg-surface text-heading flex items-center justify-center"><RotateCw className="w-5 h-5" /></span>
          <div className="flex flex-col gap-2">
            <p className="text-base/[120%] text-heading">The payment page didn&apos;t open</p>
            <p className="text-sm/[150%] text-nav-muted max-w-[320px]">{phase.message} No money has moved.</p>
          </div>
          <button className={BTN} onClick={startOver}>Try again</button>
        </div>
      ) : null}

      {/* GoodCash's page. Kept mounted (hidden) so the frame has a home before it opens. */}
      <div className={paying ? "flex flex-col gap-3" : "hidden"}>
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3">
          <span className="text-sm/none text-nav-muted">You pay</span>
          <span className="text-[15px]/none text-heading tabular-nums">
            {formatNaira(payAmount)}{expectedG ? <span className="text-nav-muted"> → about {formatAsset(expectedG, "g")}</span> : null}
          </span>
        </div>
        <div className="relative min-h-[420px]">
          {phase.kind === "opening" && (
            <div aria-busy="true" aria-label="Opening the payment page" className="absolute inset-0 rounded-[20px] tu-shimmer flex items-center justify-center">
              <span className="flex items-center gap-2 text-sm/none text-nav-muted bg-white/80 rounded-full px-3.5 py-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Opening GoodCash…
              </span>
            </div>
          )}
          <div ref={hostRef} className="gc-host" />
        </div>
        <p className="flex items-center justify-center gap-1.5 text-xs/[145%] text-nav-muted text-center">
          <Lock className="w-3.5 h-3.5 shrink-0" /> Your ID and bank details go only to GoodCash, never to GoodDrops.
        </p>
      </div>

      {available && phase.kind === "idle" && (
        <>
          <div className="flex flex-col items-center gap-4 pt-1">
            <label htmlFor="topup-amount" className="text-sm/none text-nav-muted">How much do you want to add?</label>
            <BigAmountInput id="topup-amount" value={input}
              display={unit === "usd" ? groupDollars(input) : groupDigits(input)}
              onChange={(v) => setInput(unit === "usd" ? cleanDollars(v) : cleanNaira(v))}
              prefix={unit === "usd" ? "$" : "₦"} unit="" label={unit === "usd" ? "Amount in dollars" : "Amount in naira"} />
            {usdRate && (
              /* Naira or dollars: one quiet switch. The pill slides under the choice. */
              <div role="group" aria-label="Type the amount in" className="relative grid grid-cols-2 h-9 p-0.5 rounded-full bg-surface">
                <span aria-hidden className={`absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-white shadow-[0px_1px_4px_0px_#0000001A]
                  motion-safe:transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${unit === "usd" ? "translate-x-full" : ""}`} />
                {(["ngn", "usd"] as const).map((u) => (
                  <button key={u} type="button" aria-pressed={unit === u} onClick={() => switchUnit(u)}
                    className={`relative z-10 px-4 text-[13px]/none cursor-pointer motion-safe:transition-colors ${unit === u ? "text-heading" : "text-nav-muted hover:text-heading"}`}>
                    {u === "ngn" ? "Naira" : "Dollars"}
                  </button>
                ))}
              </div>
            )}
            {unit === "usd" && validNaira(naira) && !problem && (
              <p className="text-[13px]/none text-nav-muted tabular-nums -mt-1">
                You pay <span className="text-heading">{formatNaira(naira)}</span> by bank transfer
              </p>
            )}
          </div>

          <TopUpQuoteCard
            quote={problem ? null : quote}
            loading={quoting}
            error={problem ?? quoteErr}
            empty={!naira}
            asset="g"
          />

          <button className={BTN} disabled={!quote || !!problem || !!quoteErr || quote.amountNaira !== naira} onClick={() => startPaying(naira)}>
            {quoting && !quote ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {validNaira(naira) ? `Continue to pay ${formatNaira(naira)}` : "Continue"}
          </button>
          <p className="text-center text-xs/[145%] text-nav-muted -mt-2">
            You&apos;ll pay by bank transfer on GoodCash&apos;s secure page.
          </p>

          <RecentTopUps list={recent} onOpen={(t) => { setExpectedG(null); flow.follow(t); }} />
        </>
      )}

      <p className="text-center text-[11px]/none text-nav-muted -mt-1">Powered by GoodCash</p>
    </div>
  );
}

export default TopUpPanel;
