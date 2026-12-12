"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, m } from "framer-motion";
import { Check, Copy, ExternalLink, Loader2, MapPinned, RefreshCw, TriangleAlert } from "lucide-react";
import { AdminPage, Card, EmptyState, Stat } from "@/components/admin/ui";
import { STATUS_COLOR } from "@/components/admin/CoverageMap";
import type { Area, AreaStatus } from "@/lib/coverage";

// The map is heavy (maplibre) and browser-only.
const CoverageMap = dynamic(() => import("@/components/admin/CoverageMap").then((x) => x.CoverageMap), {
  ssr: false,
  loading: () => <div className="w-full h-full bg-surface animate-pulse" />,
});

interface Data {
  generatedAt: number;
  totals: { players: number; live: number; needs: number; areas: number };
  areas: Area[];
}

const LABEL: Record<AreaStatus, string> = {
  needs: "Needs drops", low: "Running low", oversupplied: "Too many", healthy: "Healthy",
};
const FILTERS: (AreaStatus | "all")[] = ["needs", "low", "oversupplied", "healthy", "all"];
const PAGE = 40;

const n = (x: number) => x.toLocaleString("en-US");
const mins = (x: number) => (x < 60 ? `${Math.max(1, Math.round(x))} min` : x < 1440 ? `${Math.round(x / 60)} h` : `${Math.round(x / 1440)} d`);

export function CoverageBody() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AreaStatus | "all">("needs");
  const [selected, setSelected] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const r = await fetch("/api/admin/coverage", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
    } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: data?.areas.length ?? 0 };
    for (const a of data?.areas ?? []) c[a.status] = (c[a.status] ?? 0) + 1;
    return c;
  }, [data]);
  const list = useMemo(() => (data?.areas ?? []).filter((a) => filter === "all" || a.status === filter), [data, filter]);
  useEffect(() => { setShown(PAGE); }, [filter]);

  // Selecting on the map shows that area's group and scrolls it into view.
  const selectFromMap = (key: string) => {
    const a = data?.areas.find((x) => x.key === key);
    if (a && filter !== "all" && a.status !== filter) setFilter(a.status);
    setSelected(key);
    requestAnimationFrame(() => document.getElementById(`area-${key}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  return (
    <AdminPage
      title="Coverage"
      width="max-w-[1280px]"
      subtitle="Where players are against where drops are, in areas about 2 km across. Players are people who turned on drop alerts (counts only, never who). Finds and expired drops cover the last 30 days."
      actions={
        <button type="button" onClick={load} disabled={loading}
          className="h-10 px-4 rounded-full border border-line bg-white text-sm/none text-heading inline-flex items-center gap-2 cursor-pointer hover:bg-surface disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Refresh
        </button>
      }
    >
      {error && !data ? (
        <Card>
          <EmptyState icon={TriangleAlert} title="Couldn't load coverage" body="The drop list or storage didn't answer. Try again in a moment." />
          <div className="flex justify-center pb-4">
            <button type="button" onClick={load} className="h-10 px-5 rounded-full bg-brand text-white text-sm/none cursor-pointer">Try again</button>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat tone="accent" loading={!data} value={data ? n(data.totals.needs) : "-"} label="Areas needing drops" sub="Players or demand, nothing live" />
            <Stat loading={!data} value={data ? n(data.totals.players) : "-"} label="Players this week" sub="With drop alerts on" />
            <Stat loading={!data} value={data ? n(data.totals.live) : "-"} label="Drops live now" sub="Public drops on the map" />
            <Stat loading={!data} value={data ? n(data.totals.areas) : "-"} label="Areas with activity" sub="Last 30 days" />
          </div>

          {/* Status filters */}
          <div role="tablist" aria-label="Area status" className="mt-6 flex gap-2 overflow-x-auto -mx-4 px-4 lg:mx-0 lg:px-0 [scrollbar-width:none]">
            {FILTERS.map((f) => {
              const on = filter === f;
              return (
                <button key={f} type="button" role="tab" aria-selected={on} onClick={() => setFilter(f)}
                  className={`shrink-0 h-9 px-4 rounded-full text-sm/none inline-flex items-center gap-2 cursor-pointer motion-safe:transition-colors
                    ${on ? "bg-nav-active text-white" : "bg-white border border-line text-heading hover:bg-surface"}`}>
                  {f !== "all" && <span className="w-2 h-2 rounded-full" style={{ background: STATUS_COLOR[f] }} />}
                  {f === "all" ? "All" : LABEL[f]}
                  <span className={on ? "text-white/70" : "text-nav-muted"}>{data ? n(counts[f] ?? 0) : ""}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-4 items-start">
            {/* Map */}
            <div className="lg:sticky lg:top-6 h-[300px] sm:h-[380px] lg:h-[calc(100dvh-120px)] lg:max-h-[720px] rounded-3xl overflow-hidden bg-surface">
              {data && data.areas.length > 0
                ? <CoverageMap areas={data.areas} focus={list} selected={selected} onSelect={selectFromMap} />
                : <div className="w-full h-full bg-surface animate-pulse" />}
            </div>

            {/* Areas */}
            <div className="flex flex-col gap-2.5">
              {!data ? (
                Array.from({ length: 5 }, (_, i) => <div key={i} className="h-[118px] rounded-3xl bg-white animate-pulse" />)
              ) : list.length === 0 ? (
                <Card>
                  <EmptyState icon={MapPinned}
                    title={filter === "needs" ? "Nowhere is short of drops" : "No areas here"}
                    body={filter === "needs" ? "Every area with players has something to find right now." : "Nothing matches this filter yet."} />
                </Card>
              ) : (
                <>
                  <AnimatePresence initial={false}>
                    {list.slice(0, shown).map((a, i) => (
                      <m.div key={a.key} id={`area-${a.key}`}
                        initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: Math.min(i, 10) * 0.02, duration: 0.2 }}>
                        <AreaRow area={a} selected={selected === a.key} onSelect={() => setSelected(a.key)} />
                      </m.div>
                    ))}
                  </AnimatePresence>
                  {list.length > shown && (
                    <button type="button" onClick={() => setShown((s) => s + PAGE)}
                      className="h-11 rounded-full border border-line bg-white text-sm/none text-heading cursor-pointer hover:bg-surface">
                      Show {n(Math.min(PAGE, list.length - shown))} more of {n(list.length - shown)}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </AdminPage>
  );
}

function AreaRow({ area: a, selected, onSelect }: { area: Area; selected: boolean; onSelect: () => void }) {
  const [copied, setCopied] = useState(false);
  const where = `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}`;
  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(where); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* blocked */ }
  };
  const facts = [
    a.players ? `${n(a.players)} ${a.players === 1 ? "player" : "players"} nearby` : null,
    a.finds ? `${n(a.finds)} ${a.finds === 1 ? "find" : "finds"} in 30 days` : null,
    a.medianFindMins !== null ? `found in ~${mins(a.medianFindMins)}` : null,
    `${n(a.live)} live${a.live ? ` (${n(a.liveG)} G$)` : ""}`,
    a.expiredUnfound ? `${n(a.expiredUnfound)} expired unfound` : null,
  ].filter(Boolean) as string[];

  return (
    <div role="button" tabIndex={0} onClick={onSelect} onKeyDown={(e) => { if (e.key === "Enter") onSelect(); }}
      className={`rounded-3xl bg-white p-4 sm:p-5 cursor-pointer outline-none motion-safe:transition-shadow
        focus-visible:ring-2 focus-visible:ring-brand
        ${selected ? "ring-2 ring-brand shadow-[0_8px_24px_-12px_rgba(39,39,226,0.45)]" : "shadow-[0px_0px_12px_0px_#0000000A] hover:shadow-[0_6px_18px_-10px_rgba(18,22,7,0.25)]"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[12px]/none" style={{ color: STATUS_COLOR[a.status] }}>
            <span className="w-2 h-2 rounded-full" style={{ background: STATUS_COLOR[a.status] }} />{LABEL[a.status]}
          </span>
          <p className="mt-2 text-base/tight text-heading truncate">{a.label}</p>
          <p className="mt-1 text-[12px]/none text-nav-muted tabular-nums">{where}</p>
        </div>
        <div className="shrink-0 flex items-center gap-1.5">
          <button type="button" onClick={copy} aria-label="Copy location" title="Copy location"
            className="w-9 h-9 rounded-full bg-surface grid place-items-center text-heading cursor-pointer hover:bg-nav-controls">
            {copied ? <Check className="w-4 h-4 text-[#13995E]" /> : <Copy className="w-4 h-4" />}
          </button>
          <a href={`https://www.google.com/maps/search/?api=1&query=${a.lat},${a.lng}`} target="_blank" rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()} aria-label="Open in Maps" title="Open in Maps"
            className="w-9 h-9 rounded-full bg-surface grid place-items-center text-heading hover:bg-nav-controls">
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {facts.map((f) => (
          <span key={f} className="h-7 px-2.5 rounded-full bg-surface text-[12px]/none text-heading inline-flex items-center">{f}</span>
        ))}
      </div>
    </div>
  );
}
