"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, RefreshCw, Smartphone, TriangleAlert } from "lucide-react";
import { AdminPage, Card, EmptyState, RowsSkeleton, SectionTitle, Stat } from "@/components/admin/ui";
import type { ValoraDropRow, ValoraPerson, ValoraReport, ValoraStep } from "@/lib/valoraStats";

interface Data { report: ValoraReport; steps: Record<ValoraStep, number> }

const n = (x: number) => x.toLocaleString("en-US");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const date = (s: number) => new Date(s * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const when = (s: number) => new Date(s * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
const plural = (x: number, one: string) => `${n(x)} ${one}${x === 1 ? "" : "s"}`;

export function ValoraBody() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const r = await fetch("/api/admin/valora", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
    } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const r = data?.report;
  return (
    <AdminPage
      title="Valora"
      width="max-w-[1080px]"
      subtitle="People who signed in with their Valora wallet, and what they did with it. Someone who connected earlier appears here the next time they open GoodDrops, with all their past drops."
      actions={
        <button type="button" onClick={load} disabled={loading}
          className="h-10 px-4 rounded-full border border-line bg-white text-sm/none text-heading inline-flex items-center gap-2 cursor-pointer hover:bg-surface disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Refresh
        </button>
      }
    >
      {error && (
        <Card className="mb-4">
          <EmptyState icon={TriangleAlert} title="Couldn't load Valora numbers" body={data ? "These are the last numbers we got." : "Try Refresh in a moment."} />
        </Card>
      )}
      {!(error && !data) && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat tone="accent" loading={!r} value={r ? n(r.people) : "-"} label="Valora people" sub={r?.since ? `Counting since ${date(r.since)}` : "Counting has just started"} />
            <Stat loading={!r} value={r ? n(r.active7d) : "-"} label="Opened this week" sub={r ? `${n(r.new7d)} seen for the first time` : undefined} />
            <Stat loading={!r} value={r ? n(r.hidden) : "-"} label="Drops hidden" sub={r ? `${n(r.hiddenG)} G$` : undefined} />
            <Stat loading={!r} value={r ? n(r.found) : "-"} label="Drops found" sub={r ? `${n(r.foundG)} G$` : undefined} />
          </div>

          {!data || !r ? <div className="mt-4"><RowsSkeleton /></div> : (
            <div className="mt-4 flex flex-col gap-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Days days={r.days} />
                <Connecting steps={data.steps} others={r.otherSignIns} />
              </div>
              <People list={r.list} total={r.people} played={r.played} />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                <Drops title="Latest drops hidden" rows={r.recentHidden} empty="No drops hidden from a Valora wallet yet." />
                <Drops title="Latest drops found" rows={r.recentFound} empty="No drops found with a Valora wallet yet." />
              </div>
            </div>
          )}
        </>
      )}
    </AdminPage>
  );
}

function Days({ days }: { days: ValoraReport["days"] }) {
  const peak = Math.max(1, ...days.map((d) => Math.max(d.hidden, d.found)));
  return (
    <Card className="flex flex-col">
      <SectionTitle>Last 14 days</SectionTitle>
      <p className="mt-3 flex gap-4 text-sm/none text-nav-muted">
        <span className="inline-flex items-center gap-2"><i className="w-2.5 h-2.5 rounded-sm bg-brand" />Hidden</span>
        <span className="inline-flex items-center gap-2"><i className="w-2.5 h-2.5 rounded-sm bg-[#FF9825]" />Found</span>
        <span className="ml-auto">most in a day: {n(Math.max(...days.map((d) => Math.max(d.hidden, d.found))))}</span>
      </p>
      <div className="mt-5 flex-1 min-h-36 flex gap-1.5" role="img" aria-label="Drops hidden and found by Valora people each day">
        {days.map((d) => (
          <div key={d.day} title={`${d.day}: ${d.hidden} hidden, ${d.found} found`} className="flex-1 flex items-end gap-px">
            {([[d.hidden, "bg-brand"], [d.found, "bg-[#FF9825]"]] as const).map(([v, colour]) => (
              <div key={colour} className={`flex-1 rounded-t-sm ${v ? colour : "bg-line"}`} style={{ height: v ? `${Math.max(4, (v / peak) * 100)}%` : 2 }} />
            ))}
          </div>
        ))}
      </div>
      <p className="mt-2 flex justify-between text-xs/none text-nav-muted"><span>{date(Date.parse(days[0].day) / 1000)}</span><span>Today</span></p>
    </Card>
  );
}

const FAILS: [ValoraStep, string][] = [
  ["failed_walletconnect_start", "Network couldn't reach the connection service"],
  ["failed_timeout", "Valora didn't open in time"],
  ["failed_declined", "The person said no"],
  ["failed_error", "Something else"],
];

function Connecting({ steps, others }: { steps: Data["steps"]; others: number }) {
  const rows: [string, number][] = [
    ["Visits from an app browser", steps.opened],
    ["Tapped Connect with Valora", steps.started],
    ["Connected", steps.connected],
  ];
  const fails = FAILS.filter(([k]) => steps[k] > 0);
  return (
    <Card>
      <SectionTitle>Connecting, last 7 days</SectionTitle>
      <dl className="mt-4">
        {rows.map(([label, v]) => <Line key={label} label={label} value={v} />)}
      </dl>
      <p className="mt-5 text-sm/none text-heading">Didn&apos;t connect</p>
      {fails.length
        ? <dl className="mt-1">{fails.map(([k, label]) => <Line key={k} label={label} value={steps[k]} />)}</dl>
        : <p className="mt-2 text-sm/[140%] text-nav-muted">No failed tries recorded.</p>}
      <p className="mt-4 text-xs/[150%] text-nav-muted">
        {plural(others, "other person").replace("persons", "people")} signed in another way, such as email, from an app browser. Valora doesn&apos;t identify its browser, so visits and this count can include a few other apps.
      </p>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5 border-b border-line last:border-0 text-sm/[140%]">
      <dt className="text-nav-muted">{label}</dt><dd className="text-heading tabular-nums">{n(value)}</dd>
    </div>
  );
}

function People({ list, total, played }: { list: ValoraPerson[]; total: number; played: number }) {
  return (
    <Card>
      <SectionTitle>People</SectionTitle>
      {list.length === 0 ? (
        <EmptyState icon={Smartphone} title="No Valora wallets yet" body="They appear here as soon as someone opens GoodDrops signed in with their Valora wallet." />
      ) : (
        <>
          <p className="mt-2 text-sm/[140%] text-nav-muted">
            {n(played)} of {n(total)} have hidden or found a drop.{total > list.length ? ` Showing the ${n(list.length)} most active.` : ""}
          </p>
          <div className="mt-3 overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full text-sm/none text-left tabular-nums">
              <thead className="text-nav-muted sticky top-0 bg-white">
                <tr>{["Person", "Hidden", "Found", "First seen", "Last seen"].map((h, i) => (
                  <th key={h} className={`font-normal py-3 pr-4 whitespace-nowrap ${i ? "text-right last:pr-0" : ""}`}>{h}</th>))}</tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.root} className="border-t border-line text-heading">
                    <td className="py-3.5 pr-4 whitespace-nowrap"><Who a={p.wallet} /></td>
                    <td className="py-3.5 pr-4 text-right whitespace-nowrap">{n(p.hidden)}<Sub g={p.hiddenG} /></td>
                    <td className="py-3.5 pr-4 text-right whitespace-nowrap">{n(p.found)}<Sub g={p.foundG} /></td>
                    <td className="py-3.5 pr-4 text-right whitespace-nowrap text-nav-muted">{date(p.first)}</td>
                    <td className="py-3.5 text-right whitespace-nowrap text-nav-muted">{date(p.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

const Sub = ({ g }: { g: number }) => (g ? <span className="text-nav-muted"> · {n(g)} G$</span> : null);
const Who = ({ a }: { a: string }) => <Link href={`/hunter/${a}`} target="_blank" className="hover:underline">{short(a)}</Link>;

function Drops({ title, rows, empty }: { title: string; rows: ValoraDropRow[]; empty: string }) {
  return (
    <Card>
      <SectionTitle>{title}</SectionTitle>
      {rows.length === 0 ? <p className="mt-3 text-sm/[140%] text-nav-muted">{empty}</p> : (
        <ul className="mt-2 max-h-[420px] overflow-y-auto">
          {rows.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-3 border-b border-line last:border-0">
              <div className="min-w-0">
                <Link href={`/drop/${d.id}`} target="_blank" className="text-sm/none text-heading hover:underline">{n(d.amountG)} G$</Link>
                <p className="mt-1.5 text-xs/none text-nav-muted"><Who a={d.by} /> · {when(d.at)}</p>
              </div>
              <span className="shrink-0 rounded-full bg-surface px-3 py-1.5 text-xs/none text-nav-muted first-letter:uppercase">{d.state}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
