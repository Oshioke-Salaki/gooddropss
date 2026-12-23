"use client";
import { useEffect, useRef } from "react";
import { readRoot } from "@/lib/walletLink";
import { watchVerified } from "@/lib/watchVerified";

/** Tells you when this wallet becomes verified. Pass null when there's nothing to wait for. */
export function useWatchVerified(address: string | null, onVerified: () => void) {
  const cb = useRef(onVerified);
  useEffect(() => { cb.current = onVerified; });
  useEffect(() => {
    if (!address) return;
    return watchVerified(async () => !!(await readRoot(address)), () => cb.current());
  }, [address]);
}
