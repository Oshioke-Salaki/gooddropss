"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { Check, Loader2, Wallet } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { useAuth } from "@/hooks/useAuth";
import { useSponsoredWrite } from "@/lib/useSponsoredWrite";
import { confirmTx, StillPendingError, TxFailedError } from "@/lib/txOutcome";
import { friendlyClaimError } from "@/lib/claimErrors";
import { GOOD_DROPS_ADDRESS, GOOD_DROPS_ABI } from "@/lib/contracts";
import { formatG$ } from "@/lib/utils";
import { track } from "@/lib/analytics";
import { batches, isSnoozed, shouldPrompt } from "@/lib/reclaimPrompt";

// Tells someone that drops they hid ran out before anyone found them, and takes
// the G$ back to their wallet with one tap. Only "take it back": putting drops
// back on the map stays on My Drops for whoever wants it.
//
// Asked once per wallet per visit (one cheap request). "Not now" quiets it for
// a few days. It waits for a quiet moment so it never lands on top of sign-up,
// a find, or another prompt.

const snoozeKey = (a: string) => `gd:reclaim-later:${a.toLowerCase()}`;
function read(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function write(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }

const anyDialogOpen = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');
// My Drops has its own "Take it all back"; the rest are flows that mustn't be interrupted.
const HIDDEN_ON = ["/my-drops", "/admin", "/auth", "/switch-to-email", "/renew", "/qa", "/drop/"];

const checkedThisVisit = new Set<string>();

interface Waiting { ids: bigint[]; amounts: bigint[]; totalWei: bigint }

async function loadWaiting(address: string, fresh: boolean): Promise<Waiting> {
  const res = await fetch(`/api/drops/expired?address=${address.toLowerCase()}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`expired ${res.status}`);
  const j = (await res.json()) as { ids: string[]; amounts: string[]; totalWei: string };
  return { ids: j.ids.map(BigInt), amounts: j.amounts.map(BigInt), totalWei: BigInt(j.totalWei) };
}

export type Phase = "ask" | "sending" | "done" | "pending";

export function ReclaimPrompt() {
  const { address, isConnected } = useAccount();
  const { ready, authenticated } = useAuth();
  const pathname = usePathname();
  const { writeContractAsync } = useSponsoredWrite();

  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("ask");
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [backWei, setBackWei] = useState(0n);
  const [step, setStep] = useState<{ at: number; of: number } | null>(null);
  const [error, setError] = useState("");
  const busy = useRef(false);

  const hiddenHere = HIDDEN_ON.some((p) => pathname.startsWith(p)) || /^\/events\/[^/]+\/screen/.test(pathname);
  const eligible = ready && authenticated && isConnected && !!address && !hiddenHere;

  // Decide once per wallet per visit, then wait for a quiet moment.
  useEffect(() => {
    if (!eligible || open || !address) return;
    const a = address.toLowerCase();
    if (checkedThisVisit.has(a) || isSnoozed(read(snoozeKey(a)), Date.now())) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    loadWaiting(a, false).then((w) => {
      if (cancelled) return;
      checkedThisVisit.add(a);
      if (!shouldPrompt(w.totalWei)) return;
      let quiet = 0;
      const startAt = Date.now() + 4000; // let other prompts go first
      timer = setInterval(() => {
        if (Date.now() < startAt) return;
        quiet = anyDialogOpen() ? 0 : quiet + 1;
        if (quiet >= 3) {
          if (timer) clearInterval(timer);
          setWaiting(w); setBackWei(0n); setStep(null); setError(""); setPhase("ask");
          setOpen(true);
          track("reclaim_prompt", { action: "shown", drops: w.ids.length });
        }
      }, 500);
    }).catch(() => { /* try again on the next page */ });
    return () => { cancelled = true; if (timer) clearInterval(timer); };
  }, [eligible, open, address]);

  // Signing out resets the visit; switching wallets closes it.
  useEffect(() => { if (!isConnected) checkedThisVisit.clear(); }, [isConnected]);
  const shownFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (open && shownFor.current && shownFor.current !== address?.toLowerCase()) { setOpen(false); shownFor.current = undefined; return; }
    if (open) shownFor.current = address?.toLowerCase();
  }, [open, address]);

  const takeBack = useCallback(async () => {
    if (!address || busy.current) return;
    busy.current = true;
    setError("");
    setPhase("sending");
    let returned = backWei;
    try {
      // Re-read from the chain right before sending: one drop found or taken back
      // since would make the whole batch fail.
      const w = await loadWaiting(address, true);
      if (w.ids.length === 0) { setPhase("done"); return; } // nothing left (taken back elsewhere)
      setWaiting(w);
      const idBatches = batches(w.ids);
      const amtBatches = batches(w.amounts);
      for (let i = 0; i < idBatches.length; i++) {
        setStep(idBatches.length > 1 ? { at: i + 1, of: idBatches.length } : null);
        const hash = await writeContractAsync({
          address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI,
          functionName: "reclaimManyExpired", args: [idBatches[i]],
        });
        await confirmTx(hash);
        returned += amtBatches[i].reduce((s, x) => s + x, 0n);
        setBackWei(returned);
      }
      track("reclaim_prompt", { action: "done", drops: w.ids.length });
      setPhase("done");
    } catch (e) {
      setBackWei(returned);
      if (e instanceof StillPendingError) { setPhase("pending"); return; }
      const fe = friendlyClaimError(e);
      if (fe.kind !== "rejected") track("reclaim_prompt", { action: "failed", drops: waiting?.ids.length ?? 0 });
      const part = returned > 0n ? `${formatG$(returned)} G$ is already back. ` : "";
      setError(
        fe.kind === "rejected" ? (part ? `${part}Tap again to take back the rest.` : "")
          : e instanceof TxFailedError ? `${part}Some of these drops changed just now. Tap again and we'll take back what's left.`
          : fe.kind === "network" || fe.kind === "gas" ? `${part}${fe.message}`
          : `${part}That didn't go through. Please try again.`,
      );
      // Show what's still waiting after a partial success.
      if (returned > 0n) loadWaiting(address, true).then(setWaiting).catch(() => {});
      setPhase("ask");
    } finally {
      busy.current = false;
      setStep(null);
    }
  }, [address, backWei, waiting, writeContractAsync]);

  if (!open || !waiting) return null;

  const close = () => {
    if (phase === "sending") return;
    if (phase === "ask" && address) {
      write(snoozeKey(address), String(Date.now()));
      track("reclaim_prompt", { action: "later", drops: waiting.ids.length });
    }
    setOpen(false);
  };

  return (
    <ReclaimSheet
      phase={phase} count={waiting.ids.length} totalWei={waiting.totalWei} backWei={backWei}
      step={step} error={error} onTakeBack={takeBack} onClose={close}
    />
  );
}

/** The sheet itself, state in, events out (kept separate so every state can be previewed). */
export function ReclaimSheet({ phase, count, totalWei, backWei, step, error, onTakeBack, onClose }: {
  phase: Phase; count: number; totalWei: bigint; backWei: bigint;
  step: { at: number; of: number } | null; error: string;
  onTakeBack: () => void; onClose: () => void;
}) {
  const sending = phase === "sending";
  const done = phase === "done";
  const nothingLeft = done && backWei === 0n;
  const drops = `${count} ${count === 1 ? "drop" : "drops"}`;

  return (
    <Sheet
      title={done ? "All done" : phase === "pending" ? "Still going through" : "G$ waiting for you"}
      onClose={onClose}
      dismissible={!sending}
      headerAction={sending ? <span /> : undefined}
      zIndex={1450}
      width={420}
    >
      <div className="flex flex-col items-center text-center gap-5 pt-2">
        <span className={`w-16 h-16 rounded-full flex items-center justify-center ${done ? "bg-brand text-white" : "bg-brand-soft text-brand"}`}>
          {done ? <Check className="w-8 h-8" strokeWidth={2.25} /> : <Wallet className="w-8 h-8" strokeWidth={1.75} />}
        </span>

        {done ? (
          <>
            <p className="text-base/[150%] text-heading">
              {nothingLeft
                ? "These drops were already taken back. There's nothing left to move."
                : <><span className="font-medium">{formatG$(backWei)} G$</span> is back in your wallet.</>}
            </p>
            <button type="button" onClick={onClose} className="w-full h-12 rounded-full bg-brand text-white text-base/none cursor-pointer hover:bg-brand/90">
              Done
            </button>
          </>
        ) : phase === "pending" ? (
          <>
            <p className="text-base/[150%] text-heading">
              It&apos;s taking longer than usual. Your G$ will show in your wallet in a minute or two, so there&apos;s no need to tap again.
            </p>
            <button type="button" onClick={onClose} className="w-full h-12 rounded-full bg-brand text-white text-base/none cursor-pointer hover:bg-brand/90">
              OK
            </button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <p className="text-[32px]/none text-heading tabular-nums">{formatG$(totalWei)} G$</p>
              <p className="text-base/[150%] text-nav-muted">
                {count === 1 ? "A drop you hid" : `${drops} you hid`} ran out before anyone found {count === 1 ? "it" : "them"}. Take the G$ back to your wallet.
              </p>
            </div>

            <button
              type="button"
              onClick={onTakeBack}
              disabled={sending}
              className="w-full h-12 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2 cursor-pointer hover:bg-brand/90 disabled:bg-[#A4A4A4] disabled:cursor-not-allowed"
            >
              {sending && <Loader2 className="w-5 h-5 animate-spin" />}
              {sending ? (step ? `Taking it back (${step.at} of ${step.of})…` : "Taking it back…") : "Take it back"}
            </button>
            {error ? (
              <p role="status" className="text-sm/[145%] text-danger -mt-1">{error}</p>
            ) : step ? (
              <p className="text-xs/[145%] text-nav-muted -mt-1">Lots of drops, so this goes in {step.of} parts. Keep this open.</p>
            ) : null}
            {!sending && (
              <button type="button" onClick={onClose} className="h-10 px-5 -mt-2 rounded-full text-sm/none text-nav-muted cursor-pointer hover:text-heading">
                Not now
              </button>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
