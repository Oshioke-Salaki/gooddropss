"use client";
import { useEffect, useState } from "react";
import { pickNextBadge } from "@/lib/progress";
import type { WallBadge } from "@/components/profile/useHunterProfile";

/**
 * The badge you're closest to, from the (CDN-cached) badge wall. undefined
 * while loading; null when there's nothing in reach or the wall didn't load.
 */
export function useNextBadge(address: string | undefined) {
  const [state, setState] = useState<{ next: WallBadge | null; allEarned: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!address) return;
    let live = true;
    setState(undefined);
    fetch(`/api/badges?address=${address.toLowerCase()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (!live) return;
        const badges: WallBadge[] = Array.isArray(d.badges) ? d.badges : [];
        setState({ next: pickNextBadge(badges), allEarned: badges.length > 0 && badges.every((b) => b.earned) });
      })
      .catch(() => { if (live) setState({ next: null, allEarned: false }); });
    return () => { live = false; };
  }, [address]);
  return state;
}
