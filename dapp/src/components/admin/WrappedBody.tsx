"use client";
// /admin/wrapped: is anyone opening Wrapped, finishing it, sharing it, and
// what do they think of it. Read only.
import { useCallback, useEffect, useState } from "react";
import { Loader2, MessageSquareText, RefreshCw, Star, TriangleAlert } from "lucide-react";
import { AdminPage, Card, EmptyState, RowsSkeleton, SectionTitle, Stat } from "@/components/admin/ui";
import type { WrappedReport } from "@/lib/wrapped/track";

const n = (x: number) => x.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "-");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const when = (s: number) => new Date(s * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function WrappedBody() {
  const [r, setR] = useState<WrappedReport | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const res = await fetch("/api/admin/wrapped", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setR((await res.json()).report);
    } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <AdminPage
      title="Wrapped"
      width="max-w-[1080px]"
      subtitle="How many people opened their Wrapped, how far they got, what they shared, and how they rated it."
      actions={
        <button type="button" onClick={load} disabled={loading}
          className="h-10 px-4 rounded-full border border-line bg-white text-sm/none text-heading inline-flex items-center gap-2 cursor-pointer hover:bg-surface disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Refresh
        </button>
      }
    >
      {error && (
        <Card className="mb-4">
          <EmptyState icon={TriangleAlert} title="Couldn't load Wrapped numbers" body={r ? "These are the last numbers we got." : "Try Refresh in a moment."} />
        </Card>
      )}
      {!(error && !r) && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat tone="accent" loading={!r} value={r ? n(r.people) : "-"} label="People who opened theirs" sub={r ? `${n(r.opens)} opens in all` : undefined} />
            <Stat loading={!r} value={r ? n(r.finished) : "-"} label="Watched to the end" sub={r ? `${pct(r.finished, r.people)} of those who opened` : undefined} />
            <Stat loading={!r} value={r ? n(r.shares) : "-"} label="Shares" sub={r ? `${n(r.views)} views of shared Wraps` : undefined} />
            <Stat loading={!r} value={r?.feedback.average != null ? `${r.feedback.average} / 5` : "-"} label="Rating"
              sub={r ? `${n(r.feedback.count)} ${r.feedback.count === 1 ? "rating" : "ratings"}` : undefined} />
          </div>

          {!r ? <div className="mt-4"><RowsSkeleton /></div> : (
            <div className="mt-4 flex flex-col gap-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Days days={r.days} />
                <Stars stars={r.feedback.stars} count={r.feedback.count} />
              </div>
              <Comments list={r.feedback.comments} />
            </div>
          )}
        </>
      )}
    </AdminPage>
  );
}

function Days({ days }: { days: WrappedReport["days"] }) {
  const last = days.slice(-21);
  const peak = Math.max(1, ...last.map((d) => d.opens));
  return (
    <Card className="flex flex-col">
      <SectionTitle>Opens per day</SectionTitle>
      {last.length === 0 ? (
        <p className="mt-3 text-sm text-nav-muted">Nobody has opened theirs yet.</p>
      ) : (
        <>
          <p className="mt-3 text-sm/none text-nav-muted">Most in a day: {n(peak)}</p>
          <div className="mt-5 flex-1 min-h-36 flex items-end gap-1.5" role="img" aria-label="Wrapped opens per day">
            {last.map((d) => (
              <div key={d.date} title={`${day(d.date)}: ${n(d.opens)}`} className="flex-1 rounded-t-sm bg-brand"
                style={{ height: `${Math.max(4, (d.opens / peak) * 100)}%` }} />
            ))}
          </div>
          <p className="mt-2 flex justify-between text-xs/none text-nav-muted"><span>{day(last[0].date)}</span><span>{day(last[last.length - 1].date)}</span></p>
        </>
      )}
    </Card>
  );
}

function Stars({ stars, count }: { stars: WrappedReport["feedback"]["stars"]; count: number }) {
  const peak = Math.max(1, ...stars);
  return (
    <Card>
      <SectionTitle>Ratings</SectionTitle>
      {count === 0 ? <p className="mt-3 text-sm text-nav-muted">No ratings yet. They appear on the last card of a Wrapped.</p> : (
        <div className="mt-4 flex flex-col gap-2.5">
          {[5, 4, 3, 2, 1].map((s) => (
            <div key={s} className="flex items-center gap-3 text-sm/none">
              <span className="w-10 shrink-0 inline-flex items-center gap-1 text-heading tabular-nums">{s}<Star className="w-3.5 h-3.5 fill-[#FFB800] text-[#FFB800]" /></span>
              <span className="flex-1 h-2.5 rounded-full bg-surface overflow-hidden">
                <span className="block h-full rounded-full bg-brand" style={{ width: `${(stars[s - 1] / peak) * 100}%` }} />
              </span>
              <span className="w-10 text-right text-nav-muted tabular-nums">{n(stars[s - 1])}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Comments({ list }: { list: WrappedReport["feedback"]["comments"] }) {
  return (
    <Card>
      <SectionTitle>What people wrote</SectionTitle>
      {list.length === 0 ? (
        <div className="mt-2"><EmptyState icon={MessageSquareText} title="No comments yet" body="Words written with a rating show up here, newest first." /></div>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {list.map((c) => (
            <li key={c.address} className="py-3.5 flex gap-4">
              <span className="shrink-0 w-14 inline-flex items-center gap-1 text-sm/none text-heading tabular-nums">
                {c.rating}<Star className="w-3.5 h-3.5 fill-[#FFB800] text-[#FFB800]" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px]/[140%] text-heading break-words">{c.text}</p>
                <p className="mt-1 text-xs/none text-nav-muted">{short(c.address)} · {when(c.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
