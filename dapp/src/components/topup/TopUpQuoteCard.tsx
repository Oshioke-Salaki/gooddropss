"use client";
import { AlertCircle } from "lucide-react";
import { useTween } from "@/hooks/useTween";
import { formatAsset, formatUsd, perNaira, type TopUpAsset, type TopUpQuote } from "@/lib/topup";

/**
 * What arrives for the naira they typed: about how much, the least it will be,
 * and every one of GoodCash's fee lines. Loading, error and empty states all
 * keep the same height, so the sheet never jumps while they type.
 */
export function TopUpQuoteCard({ quote, loading, error, empty, asset }: {
  quote: TopUpQuote | null; loading: boolean; error: string; empty: boolean; asset: TopUpAsset;
}) {
  const amount = useTween(quote?.youGet.amount ?? 0);
  const unit = asset === "celo" ? "CELO" : "G$";

  if (error) {
    return (
      <div role="status" className="min-h-[148px] rounded-2xl bg-surface px-5 py-4 flex items-center gap-3">
        <span className="w-9 h-9 rounded-full bg-white text-danger flex items-center justify-center shrink-0"><AlertCircle className="w-[18px] h-[18px]" /></span>
        <p className="text-sm/[145%] text-heading">{error}</p>
      </div>
    );
  }

  if (empty) {
    return (
      <div className="min-h-[148px] rounded-2xl bg-surface px-5 py-4 flex flex-col justify-center gap-1.5">
        <p className="text-[15px]/[130%] text-heading">Pay from your own bank</p>
        <p className="text-sm/[145%] text-nav-muted">Choose an amount to see exactly how much {unit} lands in your wallet, with every fee shown.</p>
      </div>
    );
  }

  if (!quote) {
    return (
      <div aria-busy="true" aria-label="Getting today's price" className="min-h-[148px] rounded-2xl bg-surface px-5 py-4 flex flex-col gap-3">
        <span className="tu-shimmer h-3.5 w-24 rounded-full" />
        <span className="tu-shimmer h-8 w-44 rounded-lg" />
        <span className="tu-shimmer h-3 w-full rounded-full mt-auto" />
        <span className="tu-shimmer h-3 w-2/3 rounded-full" />
      </div>
    );
  }

  const decimals = asset === "celo" ? 3 : 0;
  return (
    <div className={`rounded-2xl bg-surface px-5 py-4 flex flex-col gap-3 transition-opacity duration-200 ${loading ? "opacity-60" : ""}`} aria-live="polite">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm/none text-nav-muted">You get about</span>
        <span className="text-[30px]/none tracking-[-0.02em] text-heading tabular-nums">
          {amount.toLocaleString("en-US", { maximumFractionDigits: decimals, minimumFractionDigits: decimals })}
          <span className="text-base text-nav-muted ml-1.5">{unit}</span>
        </span>
        <span className="text-xs/[140%] text-nav-muted">
          At least {formatAsset(quote.youGet.minimum, asset)} · ₦1 ≈ {perNaira(quote).toLocaleString("en-US", { maximumFractionDigits: asset === "celo" ? 5 : 2 })} {unit}
        </span>
      </div>
      {quote.fees.length > 0 && (
        <ul className="border-t border-line pt-3 flex flex-col gap-2">
          {quote.fees.map((f) => (
            <li key={f.label} className="flex items-center justify-between gap-3 text-[13px]/none">
              <span className="text-nav-muted truncate">{f.label}</span>
              <span className="text-heading tabular-nums shrink-0">{formatUsd(f.usd)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
