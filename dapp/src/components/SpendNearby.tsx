"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Store, UtensilsCrossed, ShoppingBag, Wrench, Bus, ChevronRight, type LucideIcon,
} from "lucide-react";
import type { LatLng, Spot } from "@/types";
import { spendNearby, shopSubline } from "@/lib/spendNearby";
import { distanceLabel } from "@/lib/dropReadiness";
import { track, type ClaimSurface } from "@/lib/analytics";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";

const CATEGORY_ICON: Record<string, LucideIcon> = {
  food: UtensilsCrossed, retail: ShoppingBag, services: Wrench, transport: Bus, other: Store,
};

// One fetch per page load, shared by every claim screen. The list is the
// public, CDN-cached live-shops feed the map already uses.
let shopsOnce: Promise<Spot[]> | null = null;
function loadShops(): Promise<Spot[]> {
  shopsOnce ??= fetch("/api/spots")
    .then((r) => (r.ok ? r.json() : { spots: [] }))
    .then((d) => (Array.isArray(d?.spots) ? (d.spots as Spot[]) : []))
    .catch(() => { shopsOnce = null; return []; });
  return shopsOnce;
}

/**
 * "Spend it nearby", shown on every claim win: the closest shops that take G$,
 * measured from the drop the hunter just claimed (they're standing there).
 * A shop close enough to pay shows Pay; the rest show how far it is. Tapping a
 * shop opens its pay sheet (in-app), or the shop's pay link on a page that has
 * no map.
 */
export function SpendNearby({
  from, surface, onOpenShop, onGrey = false,
}: {
  from: LatLng | null;
  surface: ClaimSurface;
  /** Sitting on the grey surface (hunt mode): rows go white so they still read as rows. */
  onGrey?: boolean;
  /** Opens the shop's pay sheet. Without it the row links to /?spot=<id>. */
  onOpenShop?: (spotId: string) => void;
}) {
  const [shops, setShops] = useState<Spot[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadShops().then((s) => { if (live) setShops(s); });
    return () => { live = false; };
  }, []);

  const lat = from?.lat, lng = from?.lng;
  const nearby = useMemo(
    () => (shops && lat != null && lng != null ? spendNearby(shops, { lat, lng }) : []),
    [shops, lat, lng],
  );

  const reported = useRef(false);
  useEffect(() => {
    if (!shops || reported.current) return;
    reported.current = true;
    track("spend_nearby_shown", { shops: nearby.length, surface });
  }, [shops, nearby.length, surface]);

  if (!from) return null;

  const rowBg = onGrey ? "bg-white hover:bg-white/70" : "bg-surface hover:bg-nav-controls";
  const iconBg = onGrey ? "bg-surface" : "bg-white";

  return (
    <section aria-labelledby="spend-nearby-title" className="w-full text-left">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h3 id="spend-nearby-title" className="text-base/none text-heading">Spend it nearby</h3>
        {nearby.length > 0 && <p className="text-sm/none text-nav-muted">Shops that take G$</p>}
      </div>

      {shops === null ? (
        <div className="mt-3 flex flex-col gap-2" aria-hidden>
          <Skeleton className="h-[62px] rounded-2xl" />
        </div>
      ) : nearby.length === 0 ? (
        <a
          href="/merchant"
          className={`mt-3 rounded-2xl ${rowBg} p-2 pr-4 flex items-center gap-3 motion-safe:transition-colors`}
        >
          <span className={`w-11.5 h-11.5 shrink-0 rounded-full ${iconBg} text-heading flex items-center justify-center`}>
            <Store className="w-5 h-5" strokeWidth={1.75} />
          </span>
          <span className="min-w-0 flex-1 flex flex-col gap-y-1">
            <span className="text-base/[130%] text-heading">No G$ shops near here yet</span>
            <span className="text-sm/[140%] text-nav-muted">Own a shop, or know one? Start accepting G$.</span>
          </span>
          <ChevronRight className="w-5 h-5 shrink-0 text-nav-muted" strokeWidth={1.75} />
        </a>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {nearby.map(({ spot, distanceM, payHere }, i) => {
            const Icon = CATEGORY_ICON[spot.category] ?? Store;
            const open = () => track("spend_nearby_tapped", { rank: i + 1, payHere, surface });
            const body = (
              <>
                <span className={`w-11.5 h-11.5 shrink-0 rounded-full ${iconBg} text-heading flex items-center justify-center`}>
                  <Icon className="w-5 h-5" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1 flex flex-col gap-y-1">
                  <span className="text-base/[130%] text-heading truncate">{spot.name}</span>
                  <span className="text-sm/[140%] text-nav-muted truncate">
                    {shopSubline(spot)}
                  </span>
                </span>
                {payHere ? (
                  <span className="shrink-0 h-9 px-4 rounded-full bg-brand text-white text-sm/none flex items-center">
                    Pay
                  </span>
                ) : (
                  <span className="shrink-0 flex items-center gap-1 text-sm/none text-nav-muted tabular-nums whitespace-nowrap">
                    {distanceLabel(distanceM)}
                    <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
                  </span>
                )}
              </>
            );
            const cls =
              `w-full rounded-2xl ${rowBg} p-2 pr-3 flex items-center gap-3 text-left cursor-pointer ` +
              "motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-brand";
            const label = payHere ? `Pay ${spot.name} with G$` : `${spot.name}, ${distanceLabel(distanceM)} away`;
            return (
              <li key={spot.id}>
                {onOpenShop ? (
                  <button type="button" aria-label={label} className={cls} onClick={() => { open(); onOpenShop(spot.id); }}>
                    {body}
                  </button>
                ) : (
                  <a href={`/?spot=${encodeURIComponent(spot.id)}`} aria-label={label} className={cls} onClick={open}>
                    {body}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
