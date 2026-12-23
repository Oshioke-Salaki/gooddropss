"use client";
import { useEffect, useState } from "react";
import { AlertCircle, Check, ChevronLeft, Landmark, Loader2, Plus, Wallet } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { AccountCard, BankList } from "@/components/cashout/CashOutPanel";
import { AccountFields, useNewAccount } from "@/components/cashout/AccountFields";
import { loadSavedAccounts, type SavedAccount } from "@/hooks/useCashOut";
import { useFinishWithdrawal, type FinishPhase, type Target } from "@/hooks/useFinishWithdrawal";
import { formatNaira, type Bank } from "@/lib/goodcash";
import type { ReturnedView } from "@/lib/resend";
import { track } from "@/lib/analytics";

// "Finish your withdrawal": when a bank couldn't take a payment, the money comes
// back to the player's wallet, and this sends it on with one tap. Opened by
// FinishWithdrawalPrompt, which stays small because everyone loads it.

const BTN = "w-full h-12 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2 cursor-pointer hover:bg-brand/90 transition-[transform,background-color] duration-150 active:scale-[0.98] disabled:bg-[#A4A4A4] disabled:cursor-not-allowed disabled:active:scale-100";
const QUIET = "h-10 px-5 rounded-full text-sm/none text-nav-muted cursor-pointer hover:text-heading";

export function Finish({ wallet, item, onClose }: { wallet: string; item: ReturnedView; onClose: () => void }) {
  const flow = useFinishWithdrawal(item);
  const { phase } = flow;
  const [saved] = useState<SavedAccount[]>(() => loadSavedAccounts(wallet));
  const close = () => {
    if (phase.kind === "ask") track("cashout_again", { action: "later" });
    onClose();
  };
  return <FinishSheet phase={phase} naira={flow.naira} exact={flow.exact} target={flow.target} saved={saved}
    onSend={() => void flow.send()} onPick={flow.setTarget} onClose={close} />;
}

type Step = "main" | "accounts" | "new" | "banks";

/** The sheet itself: state in, events out, so every state can be previewed. */
export function FinishSheet({ phase, naira, exact, target, saved, onSend, onPick, onClose, startAt = "main" }: {
  phase: FinishPhase; naira: number; exact: boolean; target: Target; saved: SavedAccount[];
  onSend: () => void; onPick: (a: SavedAccount) => void; onClose: () => void; startAt?: Step;
}) {
  const [step, setStep] = useState<Step>(startAt);
  const form = useNewAccount();
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [banksError, setBanksError] = useState(false);
  useEffect(() => {
    if ((step !== "new" && step !== "banks") || banks || banksError) return;
    let cancelled = false;
    fetch("/api/cashout/setup")
      .then((r) => r.json())
      .then((d: { banks?: Bank[] }) => { if (!cancelled) { if (d.banks?.length) setBanks(d.banks); else setBanksError(true); } })
      .catch(() => { if (!cancelled) setBanksError(true); });
    return () => { cancelled = true; };
  }, [step, banks, banksError]);

  const working = phase.kind === "preparing" || phase.kind === "signing";
  const following = phase.kind === "moving" || phase.kind === "checking";
  const problem = phase.kind === "ask" ? phase.error : undefined;
  const at: Step = phase.kind === "ask" ? step : "main";
  const pick = (a: SavedAccount) => { onPick(a); setStep("main"); };
  const back = () => setStep(at === "banks" ? "new" : at === "new" && saved.length ? "accounts" : "main");

  const title = at === "banks" ? "Choose your bank" : at !== "main" ? "Where should it go?"
    : phase.kind === "paid" ? "All done" : "Finish your withdrawal";

  if (phase.kind === "gone") return <EmptySheet state="none" onClose={onClose} />;

  return (
    <Sheet title={title} onClose={onClose} dismissible={!working} zIndex={1450} width={420}
      headerAction={at !== "main" ? (
        <button type="button" onClick={back} aria-label="Back"
          className="shrink-0 p-1.5 rounded-full bg-surface text-black cursor-pointer hover:opacity-80"><ChevronLeft className="w-5 h-5" /></button>
      ) : undefined}>
      {at === "accounts" ? (
        <div key="accounts" className="fw-in flex flex-col gap-4 pt-6">
          <ul className="flex flex-col gap-2.5">
            {saved.map((a) => (
              <li key={a.bankCode + a.accountNumber}>
                <button type="button" onClick={() => pick(a)} className="w-full text-left cursor-pointer rounded-2xl">
                  <AccountCard account={a} selected={a.accountNumber.slice(-4) === target.accountLast4 && a.bankName === target.bankName} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setStep("new")} className="self-start h-10 flex items-center gap-1.5 text-sm/none text-brand cursor-pointer hover:underline">
            <Plus className="w-4 h-4" /> Add another account
          </button>
        </div>
      ) : at === "new" ? (
        <div key="new" className="fw-in flex flex-col gap-4 pt-6">
          <AccountFields form={form} onPickBank={() => { setBanksError(false); setStep("banks"); }} />
          {form.account && <div className="fw-in"><AccountCard account={form.account} selected /></div>}
          {form.error && <p role="status" className="text-sm/[145%] text-danger">{form.error}</p>}
          <button type="button" className={`${BTN} mt-1`} disabled={!form.account} onClick={() => form.account && pick(form.account)}>Use this account</button>
          <p className="text-center text-xs/[145%] text-nav-muted -mt-1">Only send to an account in your own name.</p>
        </div>
      ) : at === "banks" ? (
        <div key="banks" className="fw-in pt-6">
          {banks ? <BankList banks={banks} onPick={(b) => { form.setBank(b); setStep("new"); }} />
            : banksError ? (
              <div className="flex flex-col items-center gap-3 py-6">
                <p className="text-sm/[145%] text-nav-muted">We couldn&apos;t load the banks.</p>
                <button type="button" className={QUIET} onClick={() => setBanksError(false)}>Try again</button>
              </div>
            ) : <div className="flex flex-col gap-3" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-12 rounded-full bg-surface animate-pulse" />)}</div>}
        </div>
      ) : (
        <div key="main" className="fw-in flex flex-col items-center text-center gap-6 pt-7" aria-live="polite">
          <Route state={phase.kind === "paid" ? "paid" : following || working ? "moving" : "ready"} />

          <div className="flex flex-col gap-2.5">
            <p className="text-[40px]/none text-heading tabular-nums">
              {!exact && <span className="text-xl/none text-nav-muted mr-1.5">about</span>}{formatNaira(naira)}
            </p>
            <p key={problem ?? phase.kind} role={problem ? "status" : undefined}
              className={`fw-in text-[15px]/[150%] max-w-[320px] text-balance ${problem ? "text-danger" : "text-nav-muted"}`}>
              {problem ? problem : phase.kind === "paid" ? "is in your bank account."
                : phase.kind === "checking" ? "Checking on your payment. Please don't send it again."
                : phase.kind === "moving" ? "is on its way. It usually takes a few seconds, and you can close this."
                : working ? "Sending it to your bank again. This only takes a moment."
                : phase.kind === "ask" && phase.note ? phase.note
                : "Your bank didn't accept this payment, so the money came back to your wallet. Send it again now."}
            </p>
          </div>

          <div className="w-full flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-left">
            <span className="w-9 h-9 rounded-full bg-white flex items-center justify-center shrink-0"><Landmark className="w-4 h-4 text-heading" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px]/[130%] text-heading truncate">{target.accountName || target.bankName}</span>
              <span className="flex gap-1 text-sm/[130%] text-nav-muted">
                <span className="truncate">{target.bankName}</span><span className="shrink-0">••{target.accountLast4}</span>
              </span>
            </span>
            {phase.kind === "ask" && (
              <button type="button" onClick={() => setStep(saved.length ? "accounts" : "new")}
                className="shrink-0 h-10 px-2 -mr-2 text-sm/none text-brand cursor-pointer hover:underline">Change</button>
            )}
          </div>

          {phase.kind === "paid" || following ? (
            <button type="button" className={BTN} onClick={onClose}>{phase.kind === "paid" ? "Done" : "Close"}</button>
          ) : (
            <div className="w-full flex flex-col items-center gap-2">
              <button type="button" className={BTN} onClick={onSend} disabled={working}>
                {working && <Loader2 className="w-5 h-5 animate-spin" />}
                {phase.kind === "preparing" ? "Getting it ready…" : phase.kind === "signing" ? "Sending…" : "Send to my bank"}
              </button>
              {!working && <button type="button" onClick={onClose} className={QUIET}>Not now</button>}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** Wallet to bank, with the money travelling between them. */
function Route({ state }: { state: "ready" | "moving" | "paid" }) {
  const paid = state === "paid";
  return (
    <div className="flex items-center w-full max-w-[220px]" aria-hidden>
      <span className="w-14 h-14 rounded-full bg-brand-soft text-brand flex items-center justify-center shrink-0"><Wallet className="w-6 h-6" strokeWidth={1.75} /></span>
      <span className="relative flex-1 h-2.5 mx-2">
        <span className={`absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 transition-colors duration-500 ${paid ? "border-brand" : "border-dashed border-nav-muted/40"}`} />
        {state === "moving" && <span className="fw-dot absolute top-0 -ml-[5px] w-2.5 h-2.5 rounded-full bg-brand" />}
      </span>
      <span key={paid ? "paid" : "bank"} className={`w-14 h-14 rounded-full flex items-center justify-center shrink-0 ${paid ? "fw-pop bg-brand text-white" : "bg-surface text-heading"}`}>
        {paid ? <Check className="w-7 h-7" strokeWidth={2.25} /> : <Landmark className="w-6 h-6" strokeWidth={1.75} />}
      </span>
    </div>
  );
}

/** Opened from a withdrawal: still loading, or nothing to finish. */
export function EmptySheet({ state, onRetry, onClose }: { state: "loading" | "none" | "offline"; onRetry?: () => void; onClose: () => void }) {
  if (state === "loading") {
    return (
      <Sheet title="Finish your withdrawal" onClose={onClose} zIndex={1450} width={420}>
        <div className="flex flex-col items-center gap-6 pt-7" aria-busy="true">
          <Route state="ready" />
          <div className="h-10 w-40 rounded-full bg-surface animate-pulse" />
          <div className="h-[62px] w-full rounded-2xl bg-surface animate-pulse" />
          <div className="h-12 w-full rounded-full bg-surface animate-pulse" />
        </div>
      </Sheet>
    );
  }
  const offline = state === "offline";
  return (
    <Sheet title={offline ? "Finish your withdrawal" : "Nothing left to send"} onClose={onClose} zIndex={1450} width={420}>
      <div className="flex flex-col items-center text-center gap-5 pt-7">
        <span className="w-14 h-14 rounded-full bg-surface text-heading flex items-center justify-center"><AlertCircle className="w-6 h-6" /></span>
        <p className="text-[15px]/[150%] text-nav-muted max-w-[320px]">
          {offline ? "We couldn't check this right now. Your money is safe. Please try again in a moment."
            : "This money has already been sent on, or it's too small for a bank payment. If that doesn't look right, message the GoodDrops team."}
        </p>
        <button type="button" className={BTN} onClick={offline && onRetry ? onRetry : onClose}>{offline ? "Try again" : "OK"}</button>
      </div>
    </Sheet>
  );
}
