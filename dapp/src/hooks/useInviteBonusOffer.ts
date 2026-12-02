"use client";
import { useEffect, useState } from "react";

export interface InviteBonusOffer { bonusG: number; sponsor: string; spotsLeft: number }

// One request per page view, shared by every caller.
let pending: Promise<InviteBonusOffer | null> | null = null;

/**
 * The sponsored welcome an invited newcomer can still get, or null when none is
 * running (not started, over, or every spot taken). Never throws.
 */
export function useInviteBonusOffer(enabled = true): InviteBonusOffer | null {
  const [offer, setOffer] = useState<InviteBonusOffer | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    pending ??= fetch("/api/comp/invite-bonus?summary=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d?.ok && d.phase === "live" && d.spotsLeft > 0 && d.config?.bonusG > 0
        ? { bonusG: Number(d.config.bonusG), sponsor: String(d.config.sponsor ?? ""), spotsLeft: Number(d.spotsLeft) }
        : null))
      .catch(() => { pending = null; return null; });
    pending.then((o) => { if (alive) setOffer(o); });
    return () => { alive = false; };
  }, [enabled]);
  return offer;
}
