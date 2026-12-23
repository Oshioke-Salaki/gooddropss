"use client";
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { useAuth } from "@/hooks/useAuth";
import { track } from "@/lib/analytics";
import { waitForQuiet } from "@/lib/quietMoment";
import { FINISH_EVENT, type ReturnedView } from "@/lib/resend";

// Decides when to show "Finish your withdrawal": once per visit when the app
// opens, if a bank couldn't take a payment, and whenever the Withdraw screen
// asks. The sheet itself only loads when there's something to finish.

const Finish = dynamic(() => import("@/components/cashout/FinishWithdrawal").then((m) => m.Finish), { ssr: false });
const EmptySheet = dynamic(() => import("@/components/cashout/FinishWithdrawal").then((m) => m.EmptySheet), { ssr: false });

const HIDDEN_ON = ["/admin", "/auth", "/switch-to-email", "/renew", "/qa", "/drop/"];

const checkedThisVisit = new Set<string>();

async function loadReturned(address: string): Promise<ReturnedView[]> {
  const r = await fetch(`/api/cashout/returned?wallet=${address}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`returned ${r.status}`);
  return ((await r.json()) as { data?: ReturnedView[] }).data ?? [];
}

type Open = { for: string; item: ReturnedView | "loading" | "none" | "offline"; id?: string };

export function FinishWithdrawalPrompt() {
  const { address, isConnected } = useAccount();
  const { ready, authenticated } = useAuth();
  const pathname = usePathname();
  const [open, setOpen] = useState<Open | null>(null);
  const wallet = address?.toLowerCase();

  const hiddenHere = HIDDEN_ON.some((p) => pathname.startsWith(p)) || /^\/events\/[^/]+\/screen/.test(pathname);
  const eligible = ready && authenticated && isConnected && !!wallet && !hiddenHere;

  // Once per wallet per visit, ahead of the other prompts: this is their money.
  useEffect(() => {
    if (!eligible || !wallet || checkedThisVisit.has(wallet)) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    loadReturned(wallet).then((list) => {
      if (cancelled) return;
      const item = list.find((v) => v.state === "waiting"); // one already moving needs nothing from them
      if (!item) { checkedThisVisit.add(wallet); return; }
      stop = waitForQuiet(0, () => {
        checkedThisVisit.add(wallet);
        setOpen({ for: wallet, item });
        track("cashout_again", { action: "shown" });
      });
    }).catch(() => { /* try again on the next page */ });
    return () => { cancelled = true; stop?.(); };
  }, [eligible, wallet]);

  // Asked for from the Withdraw screen.
  const fetchFor = useCallback((w: string, id?: string) => {
    setOpen({ for: w, item: "loading", id });
    loadReturned(w)
      .then((list) => list.find((v) => v.id === id) ?? "none" as const)
      .catch(() => "offline" as const)
      .then((item) => setOpen((o) => (o && o.for === w && o.id === id ? { ...o, item } : o)));
  }, []);
  useEffect(() => {
    if (!wallet) return;
    const on = (e: Event) => fetchFor(wallet, (e as CustomEvent<{ id?: string }>).detail?.id);
    window.addEventListener(FINISH_EVENT, on);
    return () => window.removeEventListener(FINISH_EVENT, on);
  }, [wallet, fetchFor]);

  useEffect(() => { if (!isConnected) checkedThisVisit.clear(); }, [isConnected]);

  if (!open || open.for !== wallet) return null;
  const close = () => setOpen(null);
  if (typeof open.item === "string") return <EmptySheet state={open.item} onRetry={() => fetchFor(open.for, open.id)} onClose={close} />;
  return <Finish key={open.item.id} wallet={open.for} item={open.item} onClose={close} />;
}
