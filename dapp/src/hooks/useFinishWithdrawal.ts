"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { celo } from "viem/chains";
import type { Address } from "viem";
import { publicClient } from "@/lib/publicClient";
import { useSponsoredWrite } from "@/lib/useSponsoredWrite";
import { friendlyClaimError, isFeeShortfall, unfinishedSend } from "@/lib/claimErrors";
import { track } from "@/lib/analytics";
import { rememberAccount, type SavedAccount } from "@/hooks/useCashOut";
import { droppedTooMuch, resendCall, resendProblem, type ResendOrder, type ResendStatus, type ReturnedView } from "@/lib/resend";

// Sends a returned withdrawal to the bank again: ask our server for the payment,
// check it ourselves, one confirmation, then follow it until the bank is paid.
//
// As with a withdrawal, once the wallet may have sent there's no "try again":
// our server looks for the payment on the blockchain, and until it can say, the
// answer is "checking".

export type FinishPhase =
  | { kind: "ask"; error?: string; note?: string }
  | { kind: "preparing" }
  | { kind: "signing" }
  | { kind: "checking" }
  | { kind: "moving" }
  | { kind: "paid" }
  | { kind: "gone" };        // already finished somewhere else

/** Where the money goes, as shown. */
export interface Target { bankName: string; accountLast4: string; accountName: string; account?: SavedAccount }

const SENT_KEY = (id: string) => `gd:cashout:again:${id}`;
const UNSURE_MS = 35 * 60_000;
const readAt = (id: string) => { try { return Number(localStorage.getItem(SENT_KEY(id))) || 0; } catch { return 0; } };
const mark = (id: string, on: boolean) => { try { if (on) localStorage.setItem(SENT_KEY(id), String(Date.now())); else localStorage.removeItem(SENT_KEY(id)); } catch { /* private mode */ } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function json<T>(url: string, init?: RequestInit): Promise<{ status: number; body: Partial<T> & { error?: string; code?: string } }> {
  try {
    const r = await fetch(url, { cache: "no-store", ...init });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  } catch {
    return { status: 0, body: { error: "You seem to be offline. Check your connection and try again." } as Partial<T> & { error: string } };
  }
}

export function useFinishWithdrawal(item: ReturnedView) {
  const { address, chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useSponsoredWrite();
  const [phase, setPhase] = useState<FinishPhase>(() =>
    item.state === "moving" ? { kind: "moving" } : Date.now() - readAt(item.id) < UNSURE_MS ? { kind: "checking" } : { kind: "ask" });
  const [naira, setNaira] = useState(item.naira);
  const [exact, setExact] = useState(item.state === "moving");
  const [target, setTargetState] = useState<Target>(item);
  /** An order made but not paid yet (the amount moved, or they closed the wallet). */
  const held = useRef<ResendOrder | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const setTarget = useCallback((a: SavedAccount) => {
    held.current = null;
    setTargetState({ bankName: a.bankName, accountLast4: a.accountNumber.slice(-4), accountName: a.accountName, account: a });
    setPhase({ kind: "ask" });
  }, []);

  const status = useCallback(async (): Promise<ResendStatus | null> => {
    const r = await json<{ status: ResendStatus; naira: number }>(`/api/cashout/${item.id}/again`);
    if (r.status !== 200 || !r.body.status) return null;
    if (r.body.naira && r.body.status !== "ready") { setNaira(r.body.naira); setExact(true); }
    return r.body.status;
  }, [item.id]);

  /** Follow it to the end. */
  const follow = useCallback(async () => {
    let wait = 2500;
    while (alive.current) {
      const st = await status();
      if (!alive.current) return;
      if (st === "paid") {
        mark(item.id, false);
        track("cashout_again", { action: "paid" });
        setPhase({ kind: "paid" });
        window.dispatchEvent(new Event("gd:verified")); // refresh balances
        return;
      }
      if (st === "refunded") {
        mark(item.id, false);
        held.current = null;
        track("cashout_again", { action: "returned" });
        setPhase({ kind: "ask", error: "Your bank didn't accept it this time either. Your money is back in your wallet, safe. Try a different account." });
        return;
      }
      if (st === "expired") { // never reached the blockchain, and can't any more
        mark(item.id, false);
        held.current = null;
        setPhase({ kind: "ask", error: "That didn't go through. Nothing left your wallet. Please try again." });
        return;
      }
      await sleep(wait);
      wait = Math.min(12_000, Math.round(wait * 1.4));
    }
  }, [item.id, status]);

  /** We don't know if the payment went out. Look for it before saying anything. */
  const lookForIt = useCallback(async (mayStillRun: boolean) => {
    setPhase({ kind: "checking" });
    const tries = mayStillRun ? 90 : 8;
    for (let i = 0; i < tries && alive.current; i++) {
      const st = await status();
      if (!alive.current) return;
      if (st && st !== "ready" && st !== "expired") { setPhase({ kind: "moving" }); void follow(); return; }
      if (st === "expired") break;
      if (i < tries - 1) await sleep(4000);
    }
    if (!alive.current) return;
    if (mayStillRun && Date.now() - readAt(item.id) < UNSURE_MS && (await status()) !== "expired") return; // stay on "checking"
    mark(item.id, false);
    held.current = null;
    setPhase({ kind: "ask", error: "That didn't go through. Nothing left your wallet. Please try again." });
  }, [follow, item.id, status]);

  // Reopened while it's on its way, or before we knew how the last try ended.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (phase.kind === "moving") void follow();
    if (phase.kind === "checking") void lookForIt(true);
  }, [phase.kind, follow, lookForIt]);

  const send = useCallback(async () => {
    if (!address || busy.current) return;
    busy.current = true;
    const wallet = address as Address;
    try {
      let order = held.current;
      if (!order || resendProblem(order, wallet, BigInt(item.maxMicro))) {
        setPhase({ kind: "preparing" });
        const r = await json<{ order: ResendOrder }>(`/api/cashout/${item.id}/again`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wallet, ...(target.account ? { bankCode: target.account.bankCode, accountNumber: target.account.accountNumber } : {}) }),
        });
        if (!alive.current) return;
        if (r.body.code === "moving") { setPhase({ kind: "moving" }); void follow(); return; }
        if (r.body.code === "paid") { setPhase({ kind: "paid" }); return; }
        if (r.body.code === "moved" || r.body.code === "not_refunded") { setPhase({ kind: "gone" }); return; }
        if (!r.body.order) { setPhase({ kind: "ask", error: r.body.error ?? "Couldn't get this ready. Nothing was sent. Please try again." }); return; }
        order = r.body.order;
        const bad = resendProblem(order, wallet, BigInt(item.maxMicro));
        if (bad) {
          console.error("[resend] refused:", bad);
          setPhase({ kind: "ask", error: "Something didn't look right, so we stopped it. Nothing was sent." });
          return;
        }
        held.current = order;
        if (target.account) rememberAccount(wallet, target.account);
        const less = droppedTooMuch(naira, order.naira);
        setNaira(order.naira); setExact(true);
        // They agreed to a bigger number: show the real one first.
        if (less) { setPhase({ kind: "ask", note: "Today's rate changed a little. This is the exact amount your bank gets." }); return; }
      }

      if (chainId !== celo.id) {
        try { await switchChainAsync({ chainId: celo.id }); }
        catch { setPhase({ kind: "ask", error: "Your wallet needs to switch to Celo first. Approve the switch, then try again." }); return; }
      }
      const call = resendCall(order);
      try { await publicClient.simulateContract({ ...call, account: wallet }); }
      catch (e) {
        const fe = friendlyClaimError(e);
        setPhase({ kind: "ask", error: fe.kind === "network" ? fe.message : "This wouldn't go through right now. Nothing was sent. Please try again." });
        return;
      }

      setPhase({ kind: "signing" });
      mark(item.id, true);
      track("cashout_again", { action: "sent" });
      try {
        await writeContractAsync(call as never, { onToppingUp: () => {} });
      } catch (e) {
        const fe = friendlyClaimError(e), unfinished = unfinishedSend(e);
        const notSent = fe.kind === "rejected" || fe.kind === "paused" || isFeeShortfall(fe.kind) || unfinished === "earlier";
        if (!alive.current) { if (notSent) mark(item.id, false); return; }
        if (notSent) { mark(item.id, false); setPhase({ kind: "ask", error: fe.kind === "rejected" ? undefined : fe.message }); return; }
        void lookForIt(unfinished === "this");
        return;
      }
      if (!alive.current) return;
      setPhase({ kind: "moving" });
      void follow();
    } finally { busy.current = false; }
  }, [address, chainId, follow, item.id, item.maxMicro, lookForIt, naira, switchChainAsync, target.account, writeContractAsync]);

  return { phase, naira, exact, target, setTarget, send };
}
