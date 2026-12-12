"use client";
import { AnimatePresence, m, useReducedMotion } from "framer-motion";
import {
  CalendarDays, Check, Clock, EyeOff, Gift, Loader2, MapPin, Puzzle, ShieldCheck, X, Zap,
} from "lucide-react";
import { readyToGo, type ReadinessRow, type RowAction, type RowState } from "@/lib/dropReadiness";

// "Before you go": the drop's rules, checked against you, before the trip.
// Rows come from lib/dropReadiness (pure, tested); this only draws them.

const ICON: Record<ReadinessRow["key"], typeof Clock> = {
  time: Clock, distance: MapPin, who: ShieldCheck, riddle: Puzzle, task: Gift, event: CalendarDays, private: EyeOff,
};

// Icon well and badge per state. Green means done; orange means hurry;
// red can't be fixed here; grey is something to know or still loading.
const TONE: Record<RowState, { well: string; icon: string; badge?: string }> = {
  ok:      { well: "bg-[#E7F7EF]", icon: "text-[#13995E]", badge: "bg-[#13995E]" },
  urgent:  { well: "bg-streak-bg", icon: "text-streak", badge: "bg-streak" },
  todo:    { well: "bg-surface", icon: "text-heading" },
  blocked: { well: "bg-[#FFF1F1]", icon: "text-danger", badge: "bg-danger" },
  loading: { well: "bg-surface", icon: "text-nav-muted" },
  info:    { well: "bg-brand-soft", icon: "text-brand" },
};

export function DropReadiness({
  rows, distanceM, onAction, busyAction,
}: {
  rows: ReadinessRow[];
  /** For the "getting closer" bar on the distance row. */
  distanceM: number | null;
  onAction: (a: RowAction) => void;
  /** An action that's in flight (e.g. finding your location): its button spins. */
  busyAction?: RowAction | null;
}) {
  const reduce = useReducedMotion();
  const checks = rows.filter((r) => r.key === "time" || r.key === "distance" || r.key === "who");
  const done = checks.filter((r) => r.state === "ok" || r.state === "urgent").length;
  const inRange = rows.find((r) => r.key === "distance")?.state === "ok";
  const allSet = readyToGo(rows) && inRange;
  const set = readyToGo(rows);
  // Your own drop has no distance row: nothing to get ready for.
  const own = !rows.some((r) => r.key === "distance");

  return (
    <section aria-label="Before you go" className="rounded-3xl border border-line overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-3">
        <h3 className="text-[15px]/none text-heading">{own ? "Your drop" : allSet ? "Ready to claim" : "Before you go"}</h3>
        {!own && <AnimatePresence mode="wait" initial={false}>
          <m.span
            key={allSet ? "all" : set ? "set" : `n${done}`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 28 }}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs/none
              ${allSet || set ? "bg-[#E7F7EF] text-[#13995E]" : "bg-surface text-nav-muted"}`}
          >
            {allSet ? <><Check className="w-3.5 h-3.5" strokeWidth={2.5} /> All set</>
              : set ? <><Check className="w-3.5 h-3.5" strokeWidth={2.5} /> Set to go</>
              : <>{done} of {checks.length} ready</>}
          </m.span>
        </AnimatePresence>}
      </header>

      <ul className="flex flex-col">
        {rows.map((r, i) => (
          <m.li
            key={r.key}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reduce ? 0 : 0.04 * i, duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="flex items-start gap-3 px-4 py-3 border-t border-line"
          >
            <StateIcon row={r} />
            <div className="flex-1 min-w-0 pt-0.5">
              <p className="text-sm/[130%] text-heading">{r.title}</p>
              <p className={`mt-1 text-[13px]/[140%] ${r.state === "blocked" ? "text-danger" : r.state === "urgent" ? "text-streak" : "text-nav-muted"}`}>
                {r.detail}
              </p>
              {r.key === "distance" && r.state === "todo" && distanceM !== null && distanceM <= 2000 && (
                <Closeness distanceM={distanceM} />
              )}
            </div>
            {r.action && (
              <button
                type="button"
                onClick={() => onAction(r.action!)}
                disabled={busyAction === r.action}
                className={`shrink-0 self-center h-8 px-3.5 rounded-full text-[13px]/none cursor-pointer outline-none
                  inline-flex items-center gap-1.5 motion-safe:transition-[transform,opacity] motion-safe:active:scale-95
                  focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-70 disabled:cursor-wait
                  ${r.state === "urgent" ? "bg-streak text-white" : "bg-nav-active text-white hover:opacity-90"}`}
              >
                {busyAction === r.action && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {r.actionLabel}
              </button>
            )}
          </m.li>
        ))}
      </ul>
    </section>
  );
}

function StateIcon({ row }: { row: ReadinessRow }) {
  const Icon = ICON[row.key];
  const t = TONE[row.state];
  return (
    <span className={`relative shrink-0 w-9 h-9 rounded-full grid place-items-center motion-safe:transition-colors motion-safe:duration-300 ${t.well}`}>
      {row.state === "loading"
        ? <Loader2 className={`w-[18px] h-[18px] animate-spin ${t.icon}`} />
        : <Icon className={`w-[18px] h-[18px] ${t.icon}`} strokeWidth={2} />}
      <AnimatePresence>
        {t.badge && (
          <m.span
            key={row.state}
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            transition={{ type: "spring", stiffness: 600, damping: 24 }}
            className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full grid place-items-center ring-2 ring-white text-white ${t.badge}`}
          >
            {row.state === "blocked" ? <X className="w-2.5 h-2.5" strokeWidth={3} />
              : row.state === "urgent" ? <Zap className="w-2.5 h-2.5" strokeWidth={3} />
              : <Check className="w-2.5 h-2.5" strokeWidth={3} />}
          </m.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/** How close they are, on a 2 km scale: fills as they walk in. */
function Closeness({ distanceM }: { distanceM: number }) {
  const pct = Math.max(4, Math.min(100, (1 - distanceM / 2000) * 100));
  return (
    <div className="mt-2.5 h-1.5 rounded-full bg-surface overflow-hidden" aria-hidden>
      <m.div
        initial={false}
        animate={{ width: `${pct}%` }}
        transition={{ type: "spring", stiffness: 120, damping: 22 }}
        className="h-full rounded-full bg-brand"
      />
    </div>
  );
}
