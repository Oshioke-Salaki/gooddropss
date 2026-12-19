"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { formatNaira } from "@/lib/goodcash";
import { isFinalTopUp, topUpLabel, type TopUpView } from "@/lib/topup";

/**
 * Past top-ups under the amount step, folded away unless one is still under
 * way. Tapping one follows it. Nothing shows until there's something to show.
 */
export function RecentTopUps({ list, onOpen }: { list: TopUpView[] | null; onOpen: (t: TopUpView) => void }) {
  const shown = (list ?? []).filter((t) => t.status !== "expired").slice(0, 5);
  const [open, setOpen] = useState(() => shown.some((t) => !isFinalTopUp(t.status)));
  if (shown.length === 0) return null;
  return (
    <div className="border-t border-line pt-4 -mb-1">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 py-1 cursor-pointer group">
        <span className="flex items-center gap-2 text-sm/none text-nav-muted group-hover:text-heading transition-colors">
          Recent top-ups
          <span className="h-5 min-w-5 px-1.5 rounded-full bg-surface text-[11px]/5 text-heading text-center tabular-nums">{shown.length}</span>
        </span>
        <ChevronDown className={`w-4 h-4 text-nav-muted transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
      </button>
      <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
        <div className="overflow-hidden" inert={!open} aria-hidden={!open}>
          <div className="flex flex-col gap-1 pt-3">
            {shown.map((t) => (
              <button key={t.id} type="button" onClick={() => onOpen(t)}
                className="flex items-center justify-between gap-3 py-2 text-left cursor-pointer hover:opacity-80">
                <span className="min-w-0">
                  <span className="block text-[15px]/[130%] text-heading tabular-nums">{formatNaira(t.amountNaira)}</span>
                  <span className="block text-xs/[130%] text-nav-muted">{new Date(t.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}</span>
                </span>
                <span className={`text-xs/none py-1.5 px-2.5 rounded-full shrink-0 ${t.status === "delivered" ? "bg-brand-soft text-brand" : t.status === "failed" ? "bg-surface text-heading" : "bg-streak-bg text-streak"}`}>
                  {topUpLabel(t.status)}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
