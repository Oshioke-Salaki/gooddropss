"use client";
// The lasting ways into Wrapped once the popup is gone: a row in the wallet
// panel and a card on the profile. Both disappear after January.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { ChevronRight } from "lucide-react";
import { WRAPPED_YEAR } from "@/lib/wrapped/stats";
import { markPromptSeen, wrappedSeason } from "@/lib/wrapped/promo";
import { prefetchWrapped } from "@/lib/wrapped/client";
import { track } from "@/lib/analytics";
import s from "./banner.module.css";

function useSeason() {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(wrappedSeason(Date.now())), []);
  return on;
}

/** Start loading the moment a finger or pointer heads for the button. */
function useWarm() {
  const { address } = useAccount();
  const warm = () => prefetchWrapped(address);
  return { onPointerEnter: warm, onPointerDown: warm, onFocus: warm };
}

function Fan({ small }: { small?: boolean }) {
  return (
    <span className={`${s.fan} ${small ? s.fanSmall : ""}`} aria-hidden>
      <span className={`${s.card} ${s.c1}`}><i /><i /></span>
      <span className={`${s.card} ${s.c2}`}><i /><i /></span>
      <span className={`${s.card} ${s.c3}`}><b>{WRAPPED_YEAR}</b><i /></span>
    </span>
  );
}

/** A hairline row for the wallet panel, in the same shape as its other rows. */
export function WrappedWalletRow({ onOpen }: { onOpen?: () => void }) {
  const on = useSeason();
  const warm = useWarm();
  if (!on) return null;
  return (
    <Link
      href="/wrapped"
      {...warm}
      onClick={() => { markPromptSeen(); track("wrapped_opened", { from: "wallet" }); onOpen?.(); }}
      className="w-full flex items-center gap-3 py-3.5 text-left cursor-pointer outline-none group focus-visible:bg-surface"
    >
      <span className={s.rowIcon}><Fan small /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]/[130%] text-heading truncate">Your Wrapped is ready</span>
        <span className="block text-xs/[140%] text-nav-muted truncate">Your year in drops, in a minute</span>
      </span>
      <span className="shrink-0 h-7 px-2.5 rounded-full text-xs/none inline-flex items-center bg-brand text-white">Take a look</span>
      <ChevronRight className="w-4 h-4 text-nav-muted shrink-0 motion-safe:transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

/** A dark card for the profile page. */
export function WrappedProfileCard() {
  const on = useSeason();
  const warm = useWarm();
  if (!on) return null;
  return (
    <div className="mb-6">
      <Link
      href="/wrapped"
      {...warm}
      onClick={() => { markPromptSeen(); track("wrapped_opened", { from: "profile" }); }}
      className={s.banner}
      aria-label={`See your GoodDrops Wrapped ${WRAPPED_YEAR}`}
    >
      <Fan />
      <span className={s.text}>
        <span className={s.label}>Your Wrapped {WRAPPED_YEAR} is ready</span>
        <span className={s.title}>See your year in drops</span>
      </span>
      <span className={s.go} aria-hidden>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </span>
      <span className={s.shine} aria-hidden />
    </Link>
    </div>
  );
}
