"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, Handshake, Link2, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { AdminPage, Card, EmptyState, RowsSkeleton, SectionTitle, Stat, Tag } from "@/components/admin/ui";
import { PARTNERS, type PartnerConfig } from "@/lib/partner";
import { partnerLink } from "@/lib/partnerClient";
import { partnerUpdate, type PartnerPerson, type PartnersReport, type PartnerSummary } from "@/lib/partnerStats";

const n = (x: number) => x.toLocaleString("en-US");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const date = (s: number) => new Date(s * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const people = (x: number) => `${n(x)} ${x === 1 ? "person" : "people"}`;
const PILL = "h-10 px-4 rounded-full border border-line bg-white text-sm/none text-heading inline-flex items-center gap-2 whitespace-nowrap cursor-pointer hover:bg-surface disabled:opacity-60";

export function PartnersBody() {
  const [report, setReport] = useState<PartnersReport | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(false);
    try {
      const r = await fetch("/api/admin/partners", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setReport((await r.json()).report);
    } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const r = report;
  const id = picked ?? (r && [...r.partners].sort((a, b) => b.people - a.people)[0]?.id) ?? PARTNERS[0]?.id;
  const chosen = r?.partners.find((p) => p.id === id);
  const config = PARTNERS.find((p) => p.id === id);

  return (
    <AdminPage
      title="Partners"
      width="max-w-[1080px]"
      subtitle="People who come to GoodDrops from our partner apps, and what they do here. Someone who signed in earlier appears the next time they open GoodDrops, with all their past drops."
      actions={
        <button type="button" onClick={load} disabled={loading} className={PILL}>
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Refresh
        </button>
      }
    >
      {error && (
        <Card className="mb-4">
          <EmptyState icon={TriangleAlert} title="Couldn't load partner numbers" body={r ? "These are the last numbers we got." : "Try Refresh in a moment."} />
        </Card>
      )}
      {!(error && !r) && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat tone="accent" loading={!r} value={r ? n(r.people) : "-"} label="From partners" sub={r ? (r.since ? `Counting since ${date(r.since)}` : "Counting has just started") : undefined} />
            <Stat loading={!r} value={r ? n(r.brought) : "-"} label="New to GoodDrops" sub="Their first drop was through a partner" />
            <Stat loading={!r} value={r ? n(r.active7d) : "-"} label="Active this week" />
            <Stat loading={!r} value={r ? n(r.brought7d) : "-"} label="New this week" sub={r ? `of ${n(r.allNew7d)} new players in all` : undefined} />
          </div>

          {!r ? <div className="mt-4"><RowsSkeleton /></div> : (
            <>
              <div role="group" aria-label="Partner" className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3">
                {r.partners.map((p) => {
                  const c = PARTNERS.find((x) => x.id === p.id);
                  return c && <PartnerCard key={p.id} config={c} p={p} on={p.id === id} onPick={() => setPicked(p.id)} />;
                })}
              </div>
              {chosen && config && <Detail key={id} config={config} p={chosen} now={r.at} />}
            </>
          )}
        </>
      )}
    </AdminPage>
  );
}

function PartnerCard({ config, p, on, onPick }: { config: PartnerConfig; p: PartnerSummary; on: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick}
      className={`min-w-0 flex items-center gap-3 rounded-2xl bg-white border p-4 text-left cursor-pointer motion-safe:transition-colors ${on ? "border-brand ring-1 ring-brand" : "border-line hover:bg-surface"}`}>
      <span className="w-10 h-10 shrink-0 rounded-full overflow-hidden bg-surface flex items-center justify-center">
        {config.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={config.logo} alt="" width={40} height={40} className="w-full h-full object-cover" />
          : <Handshake className="w-5 h-5 text-heading" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base/none text-heading truncate">{config.name}</span>
        <span className="block mt-2 text-sm/none text-nav-muted truncate">{people(p.people)} · {n(p.brought)} new</span>
      </span>
      {p.broken && <TriangleAlert className="w-5 h-5 shrink-0 text-danger" aria-label="Sign-in is failing" />}
    </button>
  );
}

function Detail({ config, p, now }: { config: PartnerConfig; p: PartnerSummary; now: number }) {
  const pct = (x: number) => (p.people ? `${Math.round((x / p.people) * 100)}% of their people` : undefined);
  return (
    <section aria-label={config.name} className="mt-4 flex flex-col gap-4">
      {p.broken && (
        <Card className="flex gap-3">
          <TriangleAlert className="w-5 h-5 shrink-0 text-danger" />
          <div>
            <p className="text-base/[130%] text-heading">{config.name} sign-in looks broken</p>
            <p className="mt-1 text-sm/[150%] text-nav-muted">
              {n(p.steps.failed)} tries failed in the last 7 days and nobody got in. Ask {config.name} to check that https://gooddrops.xyz and https://www.gooddrops.xyz are both in their Magic dashboard, under Allowed Origins.
            </p>
          </div>
        </Card>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat value={n(p.brought)} label="New to GoodDrops" sub={`${n(p.brought7d)} this week`} />
        <Stat value={n(p.active7d)} label="Active this week" sub={pct(p.active7d)} />
        <Stat value={n(p.cameBack)} label="Came back to play" sub="Played on 2 days or more" />
        <Stat value={p.verified === null ? "-" : n(p.verified)} label="Face-checked" sub={p.verified === null ? "Couldn't check just now" : pct(p.verified)} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Days days={p.days} name={config.name} />
        <Card>
          <SectionTitle>What they did</SectionTitle>
          <dl className="mt-3">
            <Line label="Already played GoodDrops before" value={n(p.here)} />
            <Line label="Signed in but never played" value={n(p.idle)} />
            <Line label="Drops found" value={`${n(p.found)} · ${n(p.foundG)} G$`} />
            <Line label="Drops hidden" value={`${n(p.hidden)} · ${n(p.hiddenG)} G$`} />
            <Line label="Friends they've brought" value={n(p.friends)} />
          </dl>
        </Card>
        <SigningIn p={p} name={config.name} />
        <Share config={config} p={p} now={now} />
      </div>
      <People list={p.list} total={p.people} name={config.name} />
    </section>
  );
}

function Days({ days, name }: { days: PartnerSummary["days"]; name: string }) {
  const most = Math.max(0, ...days.map((d) => d.playing)), peak = Math.max(1, most);
  return (
    <Card className="flex flex-col">
      <SectionTitle>People playing, last 14 days</SectionTitle>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm/none text-nav-muted">
        <span className="inline-flex items-center gap-2"><i className="w-2.5 h-2.5 rounded-sm bg-[#FF9825]" />Brand new</span>
        <span className="inline-flex items-center gap-2"><i className="w-2.5 h-2.5 rounded-sm bg-brand" />Others</span>
        <span className="ml-auto">most in a day: {n(most)}</span>
      </p>
      <div className="mt-5 flex-1 min-h-36 flex items-end gap-1.5" role="img" aria-label={`People from ${name} who hid or found a drop each day`}>
        {days.map((d) => (
          <div key={d.day} title={`${d.day}: ${d.playing} playing, ${d.brought} brand new`} className="flex-1 h-full flex flex-col justify-end">
            {d.playing === 0 ? <div className="h-0.5 bg-line" /> : (
              <div className="flex flex-col rounded-t-sm overflow-hidden" style={{ height: `${Math.max(5, (d.playing / peak) * 100)}%` }}>
                <div className="bg-[#FF9825]" style={{ flexGrow: d.brought }} />
                <div className="bg-brand" style={{ flexGrow: d.playing - d.brought }} />
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2 flex justify-between text-xs/none text-nav-muted"><span>{date(Date.parse(days[0].day) / 1000)}</span><span>Today</span></p>
    </Card>
  );
}

function SigningIn({ p, name }: { p: PartnerSummary; name: string }) {
  const s = p.steps;
  return (
    <Card>
      <SectionTitle>Signing in, last 7 days</SectionTitle>
      <dl className="mt-3">
        <Line label="Visits from their link" value={n(s.visit)} />
        <Line label={`Tapped ${name}`} value={n(s.tapped)} />
        <Line label="Entered their email" value={n(s.started)} />
        <Line label="Signed in" value={n(s.signed_in)} />
        <Line label="Closed the code screen" value={n(s.cancelled)} />
        <Line label="Failed" value={n(s.failed)} />
      </dl>
    </Card>
  );
}

function Share({ config, p, now }: { config: PartnerConfig; p: PartnerSummary; now: number }) {
  return (
    <Card>
      <SectionTitle>Share with {config.name}</SectionTitle>
      <p className="mt-3 text-sm/[150%] text-nav-muted">
        Give them this link for a button in their app. It opens {config.name} sign-in straight away, and everyone who comes through it is counted here, even if they sign in another way.
      </p>
      <p className="mt-3 rounded-2xl bg-surface px-4 py-3 text-sm/[140%] text-heading break-all">{partnerLink(config.id)}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <CopyButton text={partnerLink(config.id)} label="Copy link" Icon={Link2} />
        <CopyButton text={partnerUpdate(config.name, p, now)} label="Copy an update to send" Icon={Copy} />
      </div>
      <p className="mt-3 text-xs/[150%] text-nav-muted">The update has totals only, no names or wallets.</p>
    </Card>
  );
}

function CopyButton({ text, label, Icon }: { text: string; label: string; Icon: typeof Copy }) {
  const [state, setState] = useState<"" | "ok" | "bad">("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("ok"); } catch { setState("bad"); }
    setTimeout(() => setState(""), 2000);
  };
  return (
    <button type="button" onClick={copy} className={PILL}>
      {state === "ok" ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
      <span aria-live="polite">{state === "ok" ? "Copied" : state === "bad" ? "Couldn't copy" : label}</span>
    </button>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5 border-b border-line last:border-0 text-sm/[140%]">
      <dt className="text-nav-muted">{label}</dt><dd className="text-heading tabular-nums text-right">{value}</dd>
    </div>
  );
}

const ORIGIN = { new: ["New to us", "good"], here: ["Already played", "muted"], idle: ["Not played yet", "warn"] } as const;

function People({ list, total, name }: { list: PartnerPerson[]; total: number; name: string }) {
  return (
    <Card>
      <SectionTitle>People</SectionTitle>
      {list.length === 0 ? (
        <EmptyState icon={Handshake} title={`Nobody from ${name} yet`} body={`They appear here as soon as someone opens GoodDrops signed in with ${name}.`} />
      ) : (
        <>
          {total > list.length && <p className="mt-2 text-sm/[140%] text-nav-muted">Showing the {n(list.length)} most active of {n(total)}.</p>}
          <div className="mt-3 overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full text-sm/none text-left tabular-nums">
              <thead className="text-nav-muted sticky top-0 bg-white">
                <tr>{["Person", "", "Found", "Hidden", "Days played", "Friends", "First seen", "Last seen"].map((h, i) => (
                  <th key={i} className={`font-normal py-3 pr-4 whitespace-nowrap ${i > 1 ? "text-right last:pr-0" : ""}`}>{h || <span className="sr-only">Where they started</span>}</th>))}</tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.root} className="border-t border-line text-heading">
                    <td className="py-3.5 pr-4 whitespace-nowrap"><Link href={`/hunter/${x.wallet}`} target="_blank" className="hover:underline">{x.name ?? short(x.wallet)}</Link></td>
                    <td className="py-2 pr-4 whitespace-nowrap"><Tag tone={ORIGIN[x.origin][1]}>{ORIGIN[x.origin][0]}</Tag></td>
                    <td className="py-3.5 pr-4 text-right whitespace-nowrap">{n(x.found)}{x.foundG > 0 && <span className="text-nav-muted"> · {n(x.foundG)} G$</span>}</td>
                    <td className="py-3.5 pr-4 text-right whitespace-nowrap">{n(x.hidden)}{x.hiddenG > 0 && <span className="text-nav-muted"> · {n(x.hiddenG)} G$</span>}</td>
                    <td className="py-3.5 pr-4 text-right">{n(x.days)}</td>
                    <td className="py-3.5 pr-4 text-right">{n(x.friends)}</td>
                    <td className="py-3.5 pr-4 text-right whitespace-nowrap text-nav-muted">{date(x.first)}</td>
                    <td className="py-3.5 text-right whitespace-nowrap text-nav-muted">{date(x.last)}</td>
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
