"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { openTopUp } from "@/lib/goodcashWidget";
import { track } from "@/lib/analytics";
import {
  isFinalTopUp, partnerRefFor, topUpFromEvent, topUpKey, topUpStage,
  type TopUpAsset, type TopUpView, type WidgetEvent,
} from "@/lib/topup";

export type TopUpPhase =
  | { kind: "idle" }
  /** GoodCash's panel is loading into the sheet. */
  | { kind: "opening" }
  /** The panel is open: they're paying on GoodCash's page. */
  | { kind: "paying"; topUp: TopUpView | null }
  /** Following one top-up until it lands (or doesn't). */
  | { kind: "tracking"; topUp: TopUpView }
  | { kind: "error"; message: string };

const POLL_FAST_MS = 4_000;
const POLL_SLOW_MS = 12_000;
const SLOW_AFTER_MS = 3 * 60_000;
const GIVE_UP_AFTER_MS = 2 * 60 * 60_000;

/** Never goes backwards: a late browser event can't undo what the server said. */
export function newer(cur: TopUpView | null, next: TopUpView): TopUpView {
  if (!cur || cur.id !== next.id) return next;
  if (isFinalTopUp(cur.status)) return cur;
  if (isFinalTopUp(next.status)) return next;
  return topUpStage(next.status) >= topUpStage(cur.status) ? next : cur;
}

async function fetchMine(wallet: string): Promise<TopUpView[] | null> {
  try {
    const r = await fetch(`/api/topup?wallet=${wallet}`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as { data?: TopUpView[] };
    return Array.isArray(d.data) ? d.data : null;
  } catch { return null; }
}

/** Ask the server to follow a top-up the panel just made (it checks with GoodCash). */
async function register(id: string, wallet: string, tries = 3): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch("/api/topup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, wallet }) });
      if (r.ok || r.status === 400) return;
    } catch { /* offline for a moment */ }
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
}

/**
 * Add money: open GoodCash's panel in a box we own, then follow the order from
 * our server (which only trusts GoodCash) until the G$ is in the wallet.
 */
export function useTopUp(wallet: `0x${string}`) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<TopUpPhase>({ kind: "idle" });
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const closer = useRef<{ close(): void } | null>(null);
  const current = useRef<TopUpView | null>(null);

  const closePanel = useCallback(() => {
    const c = closer.current;
    closer.current = null;
    try { c?.close(); } catch { /* already gone */ }
  }, []);

  // Tear the panel down when the sheet goes away.
  useEffect(() => () => closePanel(), [closePanel]);

  const follow = useCallback((t: TopUpView) => {
    current.current = t;
    setPhase({ kind: "tracking", topUp: t });
  }, []);

  const onEvent = useCallback((e: WidgetEvent) => {
    const t = topUpFromEvent(e);
    if (t) {
      const next = newer(current.current, t);
      current.current = next;
      if (e.type === "topup.created") {
        track("topup_created", { amount: next.amountNaira, asset: next.asset });
        void register(next.id, wallet);
      }
      // Once the naira has arrived there's nothing left to do on GoodCash's page:
      // our own tracker takes over.
      if (topUpStage(next.status) >= 1 || isFinalTopUp(next.status)) {
        closePanel();
        setPhase({ kind: "tracking", topUp: next });
      } else {
        setPhase({ kind: "paying", topUp: next });
      }
      return;
    }
    if (e.type === "closed") {
      closer.current = null;
      const t0 = current.current;
      // Closed after an order was made: keep watching it (they may still pay).
      if (t0) setPhase({ kind: "tracking", topUp: t0 });
      else if (phaseRef.current.kind === "paying" || phaseRef.current.kind === "opening") setPhase({ kind: "idle" });
      return;
    }
    if (e.type === "error") {
      const msg = "message" in e && typeof e.message === "string" ? e.message : "Something went wrong. Try again.";
      closePanel();
      setPhase({ kind: "error", message: msg });
    }
  }, [wallet, closePanel]);

  const open = useCallback(async (container: HTMLElement, amountNaira: number, asset: TopUpAsset) => {
    const key = topUpKey();
    if (!key) { setPhase({ kind: "error", message: "Adding money isn't available yet." }); return; }
    closePanel();
    current.current = null;
    setPhase({ kind: "opening" });
    track("topup_opened", { amount: amountNaira, asset });
    try {
      closer.current = await openTopUp({
        publishableKey: key, wallet, amountNaira, asset, partnerRef: partnerRefFor(wallet), container, onEvent,
      });
      setPhase((p) => (p.kind === "opening" ? { kind: "paying", topUp: null } : p));
    } catch (err) {
      setPhase({ kind: "error", message: err instanceof Error && /GoodCash/.test(err.message) ? `${err.message}. Check your connection and try again.` : "Couldn't open the payment page. Check your connection and try again." });
    }
  }, [wallet, onEvent, closePanel]);

  // Follow the order from our server while it's under way.
  const followingId = phase.kind === "tracking" && !isFinalTopUp(phase.topUp.status) ? phase.topUp.id : null;
  useEffect(() => {
    if (!followingId) return;
    let stop = false;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stop) return;
      const list = await fetchMine(wallet);
      const mine = list?.find((x) => x.id === followingId);
      if (!stop && mine) {
        const next = newer(current.current, mine);
        current.current = next;
        setPhase((p) => (p.kind === "tracking" && p.topUp.id === next.id ? { kind: "tracking", topUp: next } : p));
        if (isFinalTopUp(next.status)) return;
      }
      if (Date.now() - started > GIVE_UP_AFTER_MS) return;
      timer = setTimeout(tick, Date.now() - started > SLOW_AFTER_MS ? POLL_SLOW_MS : POLL_FAST_MS);
    };
    timer = setTimeout(tick, 1500);
    return () => { stop = true; clearTimeout(timer); };
  }, [followingId, wallet]);

  // When the G$ lands, refresh balances everywhere.
  const delivered = phase.kind === "tracking" && phase.topUp.status === "delivered" ? phase.topUp.id : null;
  useEffect(() => {
    if (!delivered) return;
    track("topup_delivered");
    void qc.invalidateQueries();
  }, [delivered, qc]);

  /** Pick up a top-up still under way from earlier, if there is one. */
  const resume = useCallback(async () => {
    const list = await fetchMine(wallet);
    const recent = list?.find((t) => !isFinalTopUp(t.status) && Date.now() - Date.parse(t.createdAt) < GIVE_UP_AFTER_MS);
    if (recent && phaseRef.current.kind === "idle") follow(recent);
    return list;
  }, [wallet, follow]);

  const reset = useCallback(() => {
    closePanel();
    current.current = null;
    setPhase({ kind: "idle" });
  }, [closePanel]);

  return { phase, open, follow, resume, reset, closePanel };
}
