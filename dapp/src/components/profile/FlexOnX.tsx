"use client";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { XLogo } from "@/components/ui/XLogo";
import { fetchCard, savesViaSheet, shareOnX } from "@/components/avatar/avatarShare";
import { flexPost, type HunterNumbers } from "@/lib/hunterCard";
import { track } from "@/lib/analytics";

/** This hunter's numbers, from the same cached endpoint the profile uses. */
function useNumbers(address: string): HunterNumbers | null {
  const [n, setN] = useState<HunterNumbers | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/hunter?address=${address.toLowerCase()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live || !d) return;
        setN({ finds: d.claims ?? 0, foundWei: BigInt(d.totalClaimedWei ?? 0), biggestWei: BigInt(d.biggestWei ?? 0), hidden: d.created ?? 0 });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [address]);
  return n;
}

/**
 * "Flex on X": your hunter card (avatar, your numbers) as a ready post that
 * tags GoodDrops, GoodDollar and Celo. On a phone the card goes through the
 * share sheet, so it's fetched as soon as the button shows.
 */
export function FlexOnX({ address, className = "" }: { address: string; className?: string }) {
  const numbers = useNumbers(address);
  const [card, setCard] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!savesViaSheet()) return;
    let live = true;
    fetchCard(address).then((b) => { if (live) setCard(b); });
    return () => { live = false; };
  }, [address]);

  const flex = async () => {
    setBusy(true);
    try {
      const text = flexPost(numbers ?? { finds: 0, foundWei: 0n, biggestWei: 0n, hidden: 0 });
      const r = await shareOnX({ text, address, card });
      if (r !== "cancelled") track("avatar_kit", { action: "shared", via: r === "shared" ? "sheet" : "x" });
    } finally { setBusy(false); }
  };

  return (
    <button
      type="button"
      onClick={flex}
      disabled={busy}
      className={`flex items-center gap-2 h-9 px-5 rounded-full bg-brand text-white text-sm/none
        cursor-pointer motion-safe:transition-[opacity,transform] hover:opacity-90 motion-safe:active:scale-95
        whitespace-nowrap disabled:opacity-70 disabled:cursor-wait ${className}`}
    >
      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <XLogo className="w-3.5 h-3.5" />}
      Flex on X
    </button>
  );
}
