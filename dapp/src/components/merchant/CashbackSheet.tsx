"use client";
import { useCallback, useEffect, useState } from "react";
import { useSignMessage } from "wagmi";
import { Loader2, Pause, Play, ShieldCheck, Wallet } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { Notice, RetryLink, walletErrorWords, type Msg } from "@/components/ui/Notice";
import { FIELD, PRIMARY, SECONDARY } from "@/components/ui/styles";
import { publicClient } from "@/lib/publicClient";
import { ERC20_ABI, G_TOKEN_ADDRESS } from "@/lib/contracts";
import { useSponsoredWrite } from "@/lib/useSponsoredWrite";
import { confirmTx } from "@/lib/txOutcome";
import { track } from "@/lib/analytics";
import {
  COLLECT_DAYS, DEFAULTS, cashbackDigest, cashbackFor, cashbackMessage, validateCashback,
  type CashbackAction, type CashbackSettings,
} from "@/lib/cashback/config";
import type { CashbackView } from "@/lib/cashback/server";

// A shop's cashback settings. What an owner worries about, and the answer here:
//   "Is my money safe?"   G$ stays in their wallet behind a spending limit; only
//                         cashback a customer earned ever leaves it.
//   "What will it cost?"  a worked example while they type, and a monthly budget.
//   "Is it working?"      earned, waiting, collected and who came back.

const WEI = 10n ** 18n;
const PERCENTS = [2, 5, 10, 15];
const fmtG = (n: number) => `${Math.round(n).toLocaleString("en")} G$`;
const EXAMPLE_G = 1_000;

type Draft = Record<keyof CashbackSettings, string>;
const toDraft = (s: CashbackSettings): Draft => ({
  percent: String(s.percent), capG: String(s.capG), minPaymentG: String(s.minPaymentG), monthlyBudgetG: String(s.monthlyBudgetG),
});
const fromDraft = (d: Draft) => ({
  percent: Number(d.percent), capG: Number(d.capG), minPaymentG: Number(d.minPaymentG), monthlyBudgetG: Number(d.monthlyBudgetG),
});

export function CashbackSheet({ spot, owner, onClose }: { spot: { id: string; name: string }; owner: string; onClose: () => void }) {
  const { signMessageAsync } = useSignMessage();
  const { writeContractAsync } = useSponsoredWrite();
  const [view, setView] = useState<CashbackView | null>(null);
  const [seeder, setSeeder] = useState<string | null>(null);
  const [funds, setFunds] = useState<{ allowanceG: number; balanceG: number } | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<Draft>(toDraft(DEFAULTS));
  const [busy, setBusy] = useState<CashbackAction | "approve" | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/cashback?spotId=${spot.id}&owner=${owner}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const j: { view: CashbackView; seeder: string | null } = await r.json();
      setView(j.view);
      setSeeder(j.seeder);
      setLoadErr(false);
      if (j.seeder) {
        const [a, b] = await Promise.all([
          publicClient.readContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "allowance", args: [owner as `0x${string}`, j.seeder as `0x${string}`] }),
          publicClient.readContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [owner as `0x${string}`] }),
        ]).catch(() => [null, null]);
        if (a !== null && b !== null) setFunds({ allowanceG: Number((a as bigint) / WEI), balanceG: Number((b as bigint) / WEI) });
      }
      return j.view;
    } catch { setLoadErr(true); return null; } finally { setLoading(false); }
  }, [spot.id, owner]);

  // Start the form from what's saved, once.
  useEffect(() => {
    void load().then((v) => { if (v?.offer && v.offer.status !== "ended") setDraft(toDraft(v.offer)); });
  }, [load]);

  const offer = view?.offer && view.offer.status !== "ended" ? view.offer : null;
  const checked = validateCashback(fromDraft(draft));
  const settings = checked.ok ? checked.settings : null;
  const exampleBack = settings ? cashbackFor(BigInt(EXAMPLE_G) * WEI, settings) : 0;
  const changed = !offer || !settings || cashbackDigest(settings) !== cashbackDigest(offer);
  const needG = settings ? Math.max(0, settings.monthlyBudgetG - (view?.monthG ?? 0) - (view?.heldG ?? 0)) : 0;
  const limitLow = !!funds && !!offer && offer.status === "active" && funds.allowanceG < Math.min(needG, offer.capG);
  const walletLow = !!funds && !!offer && offer.status === "active" && funds.balanceG < offer.capG;

  async function act(action: CashbackAction) {
    setMsg(null);
    if (action === "save" && !settings) return;
    setBusy(action);
    const timestamp = Date.now();
    const sent = action === "save" ? settings : null;
    let signature: string;
    try {
      signature = await signMessageAsync({ message: cashbackMessage(action, spot.id, timestamp, cashbackDigest(sent)) });
    } catch {
      setBusy(null);
      setMsg({ tone: "err", text: "You didn't confirm in your wallet, so nothing changed." });
      return;
    }
    try {
      const r = await fetch("/api/cashback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: owner, signature, timestamp, spotId: spot.id, action, ...(sent ? { settings: sent } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      track("cashback_action", { action, ok: r.ok });
      if (!r.ok) { setMsg({ tone: "err", text: typeof j.error === "string" && j.error.length < 160 ? j.error : "That didn't save. Please try again." }); return; }
      setView(j.view);
      setConfirmEnd(false);
      setMsg({
        tone: "ok",
        text: action === "save" ? (offer ? "Saved." : "Cashback is on. Customers earn it on their next G$ payment.")
          : action === "pause" ? "Paused. Customers stop earning cashback; what they already earned stays."
          : action === "resume" ? "Cashback is back on."
          : "Cashback is off. G$ held for it goes back to your wallet shortly.",
      });
    } catch {
      setMsg({ tone: "err", text: "No connection. Nothing changed; try again when you're back online." });
    } finally { setBusy(null); }
  }

  async function approve() {
    if (!seeder || !settings) return;
    setBusy("approve"); setMsg(null);
    try {
      const hash = await writeContractAsync({
        address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [seeder as `0x${string}`, BigInt(settings.monthlyBudgetG) * WEI],
      });
      await confirmTx(hash);
      track("cashback_approved", { amountG: settings.monthlyBudgetG });
      setMsg({ tone: "ok", text: "Done. Cashback can go out." });
      await load();
    } catch (e) {
      setMsg({ tone: "err", text: walletErrorWords(e) });
    } finally { setBusy(null); }
  }

  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [k]: e.target.value.replace(/[^\d]/g, "").slice(0, 7) }));

  return (
    <Sheet title="Cashback" onClose={onClose} dismissible={!busy}>
      <div className="flex flex-col gap-y-5 pt-5">
        {!view && !loadErr && (
          <p className="flex items-center gap-2 text-sm/[140%] text-nav-muted" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Loading</p>
        )}
        {loadErr && !view && (
          <Notice tone="err" action={<RetryLink onClick={load} busy={loading} />}>Couldn&apos;t load your cashback.</Notice>
        )}
        {view && !seeder && <Notice tone="info">Cashback opens soon.</Notice>}

        {view && seeder && (
          <>
            {!offer && (
              <p className="text-base/[140%] text-heading">
                Give customers G$ back when they pay you. They collect it here on their next visit, from the next day, within {COLLECT_DAYS} days.
              </p>
            )}

            {offer && (
              <div className="flex flex-col gap-y-3">
                <p className="flex items-center justify-between gap-3">
                  <span className="text-base/none text-heading">{offer.status === "paused" ? "Paused" : "Running"}</span>
                  <span className="text-sm/none text-nav-muted whitespace-nowrap">{fmtG(view.monthG)} of {fmtG(offer.monthlyBudgetG)} this month</span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <Stat value={String(view.earned)} label="Earned" />
                  <Stat value={String(view.cameBack)} label="Came back" />
                  <Stat value={fmtG(view.collectedG)} label="Collected" />
                </div>
                {view.waiting > 0 && <p className="text-sm/[140%] text-nav-muted">{view.waiting} waiting to be collected ({fmtG(view.waitingG)}).</p>}
                {offer.pausedBy === "admin" && <Notice tone="warn">Our team paused your cashback. Contact us to turn it back on.</Notice>}
                {view.plan === "no-funds" && offer.status === "active" && (
                  <Notice tone="warn">Cashback is waiting. Add G$ or raise your spending limit.</Notice>
                )}
              </div>
            )}

            {/* ── Settings ──────────────────────────────────────────────── */}
            <div className="flex flex-col gap-y-4">
              <div className="flex flex-col gap-y-2">
                <p className="text-sm/none text-heading">Cashback</p>
                <div role="radiogroup" aria-label="Cashback percent" className="flex flex-wrap gap-2">
                  {PERCENTS.map((p) => {
                    const on = draft.percent === String(p);
                    return (
                      <button key={p} type="button" role="radio" aria-checked={on} onClick={() => setDraft((d) => ({ ...d, percent: String(p) }))}
                        className={`h-11 px-4 rounded-full text-sm/none cursor-pointer motion-safe:transition-colors ${on ? "bg-brand text-white" : "bg-white border border-line text-heading hover:bg-surface"}`}>
                        {p}%
                      </button>
                    );
                  })}
                  <label className="relative w-24">
                    <span className="sr-only">Other percent</span>
                    <input inputMode="numeric" value={PERCENTS.includes(Number(draft.percent)) ? "" : draft.percent} onChange={set("percent")} placeholder="Other" className={`${FIELD} h-11 pr-8`} />
                    <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm/none text-nav-muted">%</span>
                  </label>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label="Most back per payment" value={draft.capG} onChange={set("capG")} />
                <Field label="Smallest payment" value={draft.minPaymentG} onChange={set("minPaymentG")} />
                <Field label="Monthly budget" value={draft.monthlyBudgetG} onChange={set("monthlyBudgetG")} />
              </div>
              {settings
                ? <p className="text-sm/[140%] text-nav-muted">A {fmtG(EXAMPLE_G)} payment gets {fmtG(exampleBack)} back. Once a day per customer.</p>
                : <p className="text-sm/[140%] text-[#B3261E]" role="alert">{!checked.ok && checked.error}</p>}
              <button type="button" onClick={() => act("save")} disabled={!settings || !changed || !!busy} className={`${PRIMARY} w-full`}>
                {busy === "save" ? <><Loader2 className="h-4 w-4 animate-spin" /> Confirm in your wallet</> : offer ? "Save changes" : "Turn on cashback"}
              </button>
              <p className="-mt-2 text-xs/[140%] text-nav-muted text-center">Confirming in your wallet only proves it&apos;s you. No G$ moves.</p>
            </div>

            {/* ── Spending limit ────────────────────────────────────────── */}
            {offer && funds && (
              <div className="rounded-2xl border border-line p-4 flex flex-col gap-y-3">
                <div className="flex items-start gap-3">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${limitLow ? "bg-brand-soft text-brand" : "bg-surface text-heading"}`}>
                    {limitLow ? <Wallet className="h-5 w-5" strokeWidth={1.75} /> : <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-base/none text-heading">{limitLow ? "Set a spending limit" : "Spending limit set"}</p>
                    <p className="mt-2 text-sm/[140%] text-nav-muted">
                      {limitLow
                        ? "Your G$ stays in your wallet. Only cashback customers earn leaves it."
                        : `Up to ${fmtG(funds.allowanceG)}. Uncollected cashback is reused.`}
                    </p>
                  </div>
                </div>
                {walletLow && <Notice tone="warn">Wallet: {fmtG(funds.balanceG)}. Cashback waits when it&apos;s empty.</Notice>}
                {limitLow && (
                  <button type="button" onClick={approve} disabled={!!busy} className={`${PRIMARY} w-full`}>
                    {busy === "approve" ? <><Loader2 className="h-4 w-4 animate-spin" /> Confirm in your wallet</> : <>Allow up to {fmtG(settings?.monthlyBudgetG ?? offer.monthlyBudgetG)}</>}
                  </button>
                )}
              </div>
            )}

            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

            {/* ── Pause, resume, turn off ───────────────────────────────── */}
            {offer && (
              confirmEnd ? (
                <div className="rounded-2xl bg-surface p-4 flex flex-col gap-y-3">
                  <p className="text-sm/[140%] text-heading">Turn off cashback? Customers stop earning it. Cashback they already earned can still be collected, and G$ held for it comes back to your wallet.</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => act("end")} disabled={!!busy} className="h-12 px-5 rounded-full bg-danger text-white text-sm/none flex items-center justify-center gap-2 cursor-pointer motion-safe:transition-opacity hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed">
                      {busy === "end" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Turn off
                    </button>
                    <button type="button" onClick={() => setConfirmEnd(false)} disabled={!!busy} className={SECONDARY}>Keep it on</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {offer.status === "active" ? (
                    <button type="button" onClick={() => act("pause")} disabled={!!busy} className={SECONDARY}>
                      {busy === "pause" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pause className="h-4 w-4" strokeWidth={1.75} />} Pause
                    </button>
                  ) : offer.pausedBy !== "admin" ? (
                    <button type="button" onClick={() => act("resume")} disabled={!!busy} className={SECONDARY}>
                      {busy === "resume" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" strokeWidth={1.75} />} Resume
                    </button>
                  ) : null}
                  <button type="button" onClick={() => setConfirmEnd(true)} disabled={!!busy} className={SECONDARY}>Turn off</button>
                </div>
              )
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) {
  return (
    <label className="flex flex-col gap-y-2 min-w-0">
      <span className="text-sm/none text-heading">{label}</span>
      <span className="relative block">
        <input inputMode="numeric" value={value} onChange={onChange} className={`${FIELD} pr-12`} />
        <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-sm/none text-nav-muted">G$</span>
      </span>
    </label>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-surface p-3 flex flex-col gap-y-1.5 min-w-0">
      <span className="text-lg/none text-heading truncate tabular-nums">{value}</span>
      <span className="text-xs/[140%] text-nav-muted">{label}</span>
    </div>
  );
}
