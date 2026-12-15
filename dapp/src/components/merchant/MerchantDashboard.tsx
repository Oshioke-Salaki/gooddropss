"use client";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Coins, Users } from "lucide-react";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import { Notice, RetryLink } from "@/components/ui/Notice";
import { CashbackSheet } from "@/components/merchant/CashbackSheet";
import { offerLine } from "@/lib/cashback/config";
import type { MerchantDashboard as Dash } from "@/lib/merchantDashboard";
import type { CashbackView } from "@/lib/cashback/server";

// The shop owner's numbers: sales, customers (people, not wallets) and G$
// received, plus the shop's cashback in one row that opens its settings.

const fmtG = (n: number) => `${Math.round(n).toLocaleString("en")} G$`;

export function MerchantDashboard({ spot, owner, refreshKey }: { spot: { id: string; name: string }; owner: string; refreshKey?: number }) {
  const [data, setData] = useState<{ dashboard: Dash; cashback: CashbackView } | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showCashback, setShowCashback] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/spots/${spot.id}/dashboard?owner=${owner}`, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
      setErr(false);
    } catch { setErr(true); } finally { setBusy(false); }
  }, [spot.id, owner]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  if (!data) {
    return err
      ? <Notice tone="err" action={<RetryLink onClick={load} busy={busy} />}>Couldn&apos;t load your numbers.</Notice>
      : (
        <div className="grid grid-cols-2 gap-3" aria-busy="true" aria-label="Loading your numbers">
          {[0, 1, 2, 3].map((i) => <div key={i} className="rounded-2xl bg-surface p-4 flex flex-col gap-y-2"><Skeleton className="h-6 w-16 bg-white" /><Skeleton className="h-3 w-20 bg-white" /></div>)}
        </div>
      );
  }

  const { dashboard: d, cashback: cb } = data;
  const peak = Math.max(1, ...d.days.map((x) => x.g));
  const offer = cb.offer && cb.offer.status !== "ended" ? cb.offer : null;

  return (
    <div className="flex flex-col gap-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Tile value={fmtG(d.todayG)} label={`Today · ${d.todayPayments} ${d.todayPayments === 1 ? "payment" : "payments"}`} />
        <Tile value={fmtG(d.monthG)} label={`Last 30 days · ${d.monthPayments} ${d.monthPayments === 1 ? "payment" : "payments"}`} />
        <Tile value={String(d.customers30d)} label={d.repeat30d ? `Customers · ${d.repeat30d} came back` : "Customers, last 30 days"} />
        <Tile value={fmtG(d.totalG)} label={`All time · ${d.totalPayments} ${d.totalPayments === 1 ? "payment" : "payments"}`} />
      </div>

      {d.totalPayments > 0 && (
        <div className="rounded-2xl bg-surface p-4 flex flex-col gap-y-3">
          <p className="flex items-baseline justify-between gap-3 text-sm/none">
            <span className="text-heading">G$ received each day</span>
            <span className="text-nav-muted whitespace-nowrap">last 14 days</span>
          </p>
          <div className="h-20 flex items-end gap-1" role="img" aria-label={`G$ received each day for 14 days, most ${fmtG(peak)}`}>
            {d.days.map((x) => (
              <div key={x.day} className="flex-1 h-full flex items-end" title={`${x.day}: ${fmtG(x.g)}`}>
                <div className={`w-full rounded-t ${x.g ? "bg-brand" : "bg-line"}`} style={{ height: x.g ? `${Math.max(6, (x.g / peak) * 100)}%` : "2px" }} />
              </div>
            ))}
          </div>
          <p className="flex justify-between text-xs/none text-nav-muted"><span>{shortDay(d.days[0].day)}</span><span>Today</span></p>
          {d.new7d !== null && d.new7d > 0 && (
            <p className="flex items-center gap-2 text-sm/[140%] text-nav-muted">
              <Users className="h-4 w-4 shrink-0" strokeWidth={1.75} /> {d.new7d} new {d.new7d === 1 ? "customer" : "customers"} this week
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => setShowCashback(true)}
        className="w-full rounded-full bg-brand-soft p-2 pr-4 flex items-center gap-3 text-left cursor-pointer motion-safe:transition-colors hover:bg-brand-soft/70"
      >
        <span className="w-11.5 h-11.5 shrink-0 rounded-full bg-white text-brand flex items-center justify-center">
          <Coins className="w-5 h-5" strokeWidth={1.75} />
        </span>
        <span className="flex-1 min-w-0 flex flex-col gap-y-1">
          <span className="text-base/none text-brand">{offer ? "Cashback" : "Give cashback"}</span>
          <span className="text-sm/[140%] text-brand/70">
            {offer
              ? `${offerLine(offer)} · ${offer.status === "paused" ? "Paused" : `${cb.cameBack} came back`}`
              : "Bring customers back with G$ on their next visit"}
          </span>
        </span>
        <ChevronRight className="w-5 h-5 shrink-0 text-brand" strokeWidth={2} aria-hidden />
      </button>

      {showCashback && (
        <CashbackSheet spot={spot} owner={owner} onClose={() => { setShowCashback(false); void load(); }} />
      )}
    </div>
  );
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-surface p-4 flex flex-col gap-y-2 min-w-0">
      <span className="text-2xl/none text-heading truncate tabular-nums">{value}</span>
      <span className="text-sm/[140%] text-nav-muted">{label}</span>
    </div>
  );
}

function shortDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
