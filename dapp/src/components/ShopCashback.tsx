"use client";
import { useCallback, useEffect, useState } from "react";
import { Check, Coins, Loader2, RotateCcw } from "lucide-react";
import { useSignedInAccount } from "@/hooks/useSignedInAccount";
import { useDropClaim } from "@/hooks/useDropClaim";
import { haversineDistance } from "@/lib/utils";
import { CLAIM_RADIUS_M } from "@/lib/contracts";
import { COLLECT_DAYS, offerLine, readyDay } from "@/lib/cashback/config";
import { track } from "@/lib/analytics";
import type { LatLng } from "@/types";

// A shop's cashback, where the customer already is:
//   - shop sheet: the offer ("5% back, up to 50 G$"), and any cashback of
//     theirs here: on its way, ready from a day, or ready to collect now.
//   - receipt: what this payment just earned.
// Collecting is an ordinary claim (useDropClaim); the server only signs it for
// the person who paid, at the shop, from the next day (api/claim-proof).

interface Offer { percent: number; capG: number; minPaymentG: number }
interface Mine { key: string; amountG: number; availableAt: number; expiry: number; state: "preparing" | "waiting" | "ready"; dropId: string | null }
type Load = { state: "loading" } | { state: "ready"; offer: Offer | null; mine: Mine[] } | { state: "failed" };

/** What a payment earned, from the payment record's answer. */
export type Earned = { amountG: number; availableAt?: number; reason?: string } | null;

const WEI = 10n ** 18n;
const now = () => Math.floor(Date.now() / 1000);

export function ShopCashback({
  spot, userLocation, surface, earned,
}: {
  spot: { id: string; lat: number; lng: number };
  userLocation: LatLng | null;
  surface: "sheet" | "receipt";
  /** Receipt only: undefined while the payment is being recorded. */
  earned?: Earned;
}) {
  const { address } = useSignedInAccount();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const { claim, status, errMsg } = useDropClaim("cashback");

  const fetchIt = useCallback(async (signal?: AbortSignal) => {
    const qs = new URLSearchParams({ spotId: spot.id, ...(address ? { address } : {}) });
    const r = await fetch(`/api/cashback/shop?${qs}`, { cache: "no-store", signal });
    if (!r.ok) throw new Error(String(r.status));
    const d = await r.json();
    setLoad({ state: "ready", offer: d.offer ?? null, mine: Array.isArray(d.mine) ? d.mine : [] });
  }, [spot.id, address]);

  // One quiet retry: this is a bonus beside a payment, never an error in front of it.
  useEffect(() => {
    if (surface === "receipt") return;
    const ac = new AbortController();
    (async () => {
      for (let i = 0; i < 2; i++) {
        try { await fetchIt(ac.signal); return; } catch {
          if (ac.signal.aborted) return;
          if (i === 0) await new Promise((r) => setTimeout(r, 2500));
        }
      }
      if (!ac.signal.aborted) setLoad({ state: "failed" });
    })();
    return () => ac.abort();
  }, [fetchIt, surface]);

  useEffect(() => {
    if (surface === "receipt" && earned?.amountG) track("cashback_earned_shown", { amountG: earned.amountG });
  }, [surface, earned?.amountG]);

  // ── Receipt ────────────────────────────────────────────────────────────────
  if (surface === "receipt") {
    if (earned === undefined) return null;
    if (earned?.amountG && earned.availableAt) {
      return (
        <Row tone="brand" icon={<Coins className="w-5 h-5" strokeWidth={1.75} />}
          title={`You earned ${earned.amountG.toLocaleString("en")} G$ back`}
          body={`Collect it here from ${readyDay(earned.availableAt, now())}, within ${COLLECT_DAYS} days.`} />
      );
    }
    if (earned?.reason === "once-a-day") {
      return <Row tone="muted" icon={<Coins className="w-5 h-5" strokeWidth={1.75} />} title="Cashback is once a day" body="You already earned cashback here today." />;
    }
    if (earned?.reason === "not-verified") {
      return <Row tone="muted" icon={<Coins className="w-5 h-5" strokeWidth={1.75} />} title="Verify to earn cashback" body="This shop gives G$ back to verified GoodDollar members." />;
    }
    if (earned?.reason === "budget") {
      return <Row tone="muted" icon={<Coins className="w-5 h-5" strokeWidth={1.75} />} title="Cashback is used up this month" body="This shop has given all its cashback for the month. It starts again next month." />;
    }
    return null;
  }

  // ── Shop sheet ─────────────────────────────────────────────────────────────
  if (load.state !== "ready") return null;
  const { offer, mine } = load;
  const ready = mine.find((m) => m.state === "ready" && m.dropId);
  const later = mine.filter((m) => m !== ready);
  if (!offer && !mine.length) return null;

  const distance = userLocation ? haversineDistance(userLocation.lat, userLocation.lng, spot.lat, spot.lng) : null;
  const here = distance !== null && distance <= CLAIM_RADIUS_M;

  async function collect(m: Mine) {
    if (!address || !m.dropId) return;
    // A retry after an error is handled by the claim itself (it looks before trying again).
    await claim({ dropId: BigInt(m.dropId), amount: BigInt(m.amountG) * WEI, address, userLocation });
  }

  return (
    <div className="flex flex-col gap-y-3">
      {ready && (
        <div className="rounded-3xl border border-line bg-white p-4 flex flex-col gap-y-3" role="status" aria-live="polite">
          <div className="flex items-center gap-3">
            <span className="w-11.5 h-11.5 shrink-0 rounded-full bg-brand-soft text-brand flex items-center justify-center">
              {status === "done" ? <Check className="w-5 h-5" strokeWidth={2} /> : <Coins className="w-5 h-5" strokeWidth={1.75} />}
            </span>
            <div className="min-w-0 flex-1 flex flex-col gap-y-1">
              <p className="text-base/none text-heading">
                {status === "done" ? `${ready.amountG.toLocaleString("en")} G$ collected` : `Your cashback · ${ready.amountG.toLocaleString("en")} G$`}
              </p>
              <p className="text-sm/[140%] text-nav-muted">
                {status === "done" ? "It's in your wallet." : here ? "Ready to collect." : "Come to the shop to collect it."}
              </p>
            </div>
          </div>
          {status !== "done" && (
            <button
              type="button"
              onClick={() => collect(ready)}
              disabled={!here || status === "claiming" || status === "gassing" || status === "gone"}
              className="w-full h-12 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2 cursor-pointer
                motion-safe:transition-colors hover:bg-brand/90 disabled:bg-[#A4A4A4] disabled:cursor-not-allowed disabled:hover:bg-[#A4A4A4]"
            >
              {(status === "claiming" || status === "gassing") && <Loader2 className="w-5 h-5 animate-spin" />}
              {status === "claiming" || status === "gassing" ? "Collecting…"
                : status === "error" ? <><RotateCcw className="w-4 h-4" /> Try again</>
                : here ? "Collect" : "Get closer to collect"}
            </button>
          )}
          {errMsg && <p className="text-sm/[140%] text-danger" role="alert">{errMsg}</p>}
        </div>
      )}

      {later.map((m) => (
        <Row key={m.key} tone="muted" icon={<Coins className="w-5 h-5" strokeWidth={1.75} />}
          title={`Your cashback · ${m.amountG.toLocaleString("en")} G$`}
          body={m.state === "preparing" ? `On its way. Ready here from ${readyDay(m.availableAt, now())}.` : `Ready here from ${readyDay(m.availableAt, now())}.`} />
      ))}

      {offer && !ready && !later.length && (
        <Row tone="brand" icon={<Coins className="w-5 h-5" strokeWidth={1.75} />}
          title={`Cashback · ${offerLine(offer)}`}
          body={`On payments of ${offer.minPaymentG.toLocaleString("en")} G$ or more. Collect it on your next visit.`} />
      )}
    </div>
  );
}

function Row({ tone, icon, title, body }: { tone: "brand" | "muted"; icon: React.ReactNode; title: string; body: string }) {
  const brand = tone === "brand";
  return (
    <div className={`w-full rounded-3xl p-2 pr-5 flex items-center gap-3 text-left ${brand ? "bg-brand-soft" : "bg-surface"}`}>
      <span className={`w-11.5 h-11.5 shrink-0 rounded-full bg-white flex items-center justify-center ${brand ? "text-brand" : "text-heading"}`}>{icon}</span>
      <span className="min-w-0 flex-1 flex flex-col gap-y-1 py-1">
        <span className={`text-base/[130%] ${brand ? "text-brand" : "text-heading"}`}>{title}</span>
        <span className={`text-sm/[140%] ${brand ? "text-brand/70" : "text-nav-muted"}`}>{body}</span>
      </span>
    </div>
  );
}
