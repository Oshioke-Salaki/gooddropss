// The impact report, as the sponsor, a shared link and admins all see it.
// No hooks, so it renders on the server (the shared page) and in the browser
// (the portal and admin) from the same data.
//
// Reading order: who it reached (the four numbers), what that means (new
// people, people who came back), then how it went day by day, where and when.

import { Repeat, ShieldCheck, UserPlus } from "lucide-react";
import { CampaignDisc } from "@/components/CampaignDisc";
import type { AonReport } from "@/lib/alwaysOn/report";

const CARD = "bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A]";
const n = (x: number) => Math.round(x).toLocaleString("en");
const g = (x: number) => `${x >= 100 ? Math.round(x).toLocaleString("en") : x.toLocaleString("en", { maximumFractionDigits: 2 })} G$`;
const hh = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
const lagosDate = (s: number) => new Date(s * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const STATUS: Record<AonReport["campaign"]["status"], string> = {
  pending: "Waiting for review", rejected: "Needs a change", active: "Running", paused: "Paused", ended: "Ended",
};

function updated(at: number, nowS: number): string {
  const m = Math.max(0, Math.round((nowS - at) / 60));
  return m < 2 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function Stat({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub: string }) {
  return (
    <div className={`${CARD} min-w-0 p-5`}>
      <p className="text-sm/none text-nav-muted">{label}</p>
      <p className="mt-3 whitespace-nowrap text-3xl/none text-heading tabular-nums lg:text-4xl/none">
        {value}{unit && <span className="ml-1 text-base/none text-nav-muted lg:text-lg/none">{unit}</span>}
      </p>
      <p className="mt-2 text-xs/[140%] text-nav-muted">{sub}</p>
    </div>
  );
}

function Daily({ r }: { r: AonReport }) {
  const max = Math.max(1, ...r.days.map((d) => d.people));
  const any = r.days.some((d) => d.found > 0);
  return (
    <div className={`${CARD} p-5 sm:p-6`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <h3 className="text-xl/none text-heading">People reached each day</h3>
        {any && <span className="text-xs/none text-nav-muted tabular-nums">most in a day: {n(max)}</span>}
      </div>
      {!any ? (
        <p className="mt-4 text-sm/[140%] text-nav-muted">No finds yet. Each day fills in as people find your drops.</p>
      ) : (
        <>
          <div className="mt-5 flex h-36 items-end gap-[3px]" role="img"
            aria-label={`People reached each day, from ${shortDay(r.days[0].day)} to ${shortDay(r.days.at(-1)!.day)}. Most in a day: ${max}.`}>
            {r.days.map((d) => (
              <div key={d.day} className="flex h-full min-w-0 flex-1 items-end" title={`${shortDay(d.day)}: ${d.people} ${d.people === 1 ? "person" : "people"}, ${d.found} drop${d.found === 1 ? "" : "s"} found`}>
                <span className={`block w-full rounded-t-[3px] ${d.people ? "bg-brand" : "bg-surface"}`} style={{ height: d.people ? `${Math.max(4, (d.people / max) * 100)}%` : "3px" }} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-xs/none text-nav-muted">
            <span>{shortDay(r.days[0].day)}</span>
            <span>{r.days.length > 1 ? "Today" : ""}</span>
          </div>
        </>
      )}
    </div>
  );
}

function Areas({ r }: { r: AonReport }) {
  if (!r.areas.length) return null;
  return (
    <div className={`${CARD} p-5 sm:p-6`}>
      <h3 className="mb-4 text-xl/none text-heading">Where</h3>
      <table className="w-full text-sm/none tabular-nums">
        <thead>
          <tr className="text-left text-xs/none text-nav-muted">
            <th className="pb-3 font-normal">Area</th>
            <th className="pb-3 text-right font-normal">Found</th>
            <th className="pb-3 text-right font-normal">People</th>
            <th className="pb-3 text-right font-normal">G$</th>
          </tr>
        </thead>
        <tbody>
          {r.areas.map((a) => (
            <tr key={a.label} className="border-t border-line">
              <td className="py-3 pr-3 text-heading [overflow-wrap:anywhere]">{a.label}</td>
              <td className="whitespace-nowrap py-3 pl-3 text-right text-heading">{n(a.found)}<span className="text-nav-muted"> of {n(a.placed)}</span></td>
              <td className="py-3 pl-3 text-right text-heading">{n(a.people)}</td>
              <td className="whitespace-nowrap py-3 pl-3 text-right text-heading">{n(a.g)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Hours({ r }: { r: AonReport }) {
  if (!r.dropsFound) return null;
  const max = Math.max(1, ...r.hours);
  const hot = (h: number) => !!r.busiest && h >= r.busiest.from && h < r.busiest.to;
  return (
    <div className={`${CARD} p-5 sm:p-6`}>
      <h3 className="text-xl/none text-heading">When</h3>
      <p className="mt-2 text-sm/[140%] text-nav-muted">
        {r.busiest ? <>Busiest: <span className="text-heading">{hh(r.busiest.from)} to {hh(r.busiest.to)}</span> (Nigeria time)</> : "A few more finds and the busiest hours show here."}
      </p>
      <div className="mt-5 flex h-20 items-end gap-[3px]" role="img" aria-label="Finds by hour of the day">
        {r.hours.map((x, h) => (
          <div key={h} className="flex h-full min-w-0 flex-1 items-end" title={`${hh(h)}: ${x} found`}>
            <span className={`block w-full rounded-t-[3px] ${x ? (hot(h) ? "bg-brand" : "bg-brand/35") : "bg-surface"}`} style={{ height: x ? `${Math.max(6, (x / max) * 100)}%` : "3px" }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs/none text-nav-muted tabular-nums">
        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
      </div>
    </div>
  );
}

export function ImpactReport({ r, nowS }: { r: AonReport; nowS: number }) {
  const c = r.campaign;
  const period = r.since ? `${lagosDate(r.since)} to ${c.status === "ended" ? "the end" : "today"}` : "Not started yet";
  const pct = r.findRate === null ? null : Math.round(r.findRate * 100);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex min-w-0 items-center gap-3">
        <CampaignDisc campaign={{ id: c.id, name: c.name, description: c.description, color: c.color, logo: c.logo, ownerAddress: "", createdAt: c.createdAt }} size={52} />
        <div className="min-w-0">
          <h2 className="truncate text-2xl/none text-heading lg:text-3xl/none">{c.name}</h2>
          <p className="mt-2 text-sm/[140%] text-nav-muted">Impact report · {period} · {STATUS[c.status]}</p>
        </div>
      </header>

      {r.dropsPlaced === 0 ? (
        <div className={`${CARD} p-6`}>
          <p className="text-xl/none text-heading">Nothing to report yet</p>
          <p className="mt-3 text-sm/[140%] text-nav-muted">Once drops go out, this page shows how many people they reached, day by day.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="People reached" value={n(r.people)} sub="Verified people, each counted once" />
            <Stat label="G$ found" value={n(r.gFound)} unit="G$" sub="Given to those people" />
            <Stat label="Drops found" value={n(r.dropsFound)} sub={`Of ${n(r.dropsPlaced)} placed${pct === null ? "" : ` · ${pct}% found`}`} />
            <Stat label="Cost per person" value={r.costPerPersonG === null ? "None yet" : g(r.costPerPersonG).replace(" G$", "")} unit={r.costPerPersonG === null ? undefined : "G$"} sub="For each person reached" />
          </div>

          {r.people > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className={`${CARD} flex items-center gap-4 p-5`}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand"><UserPlus className="h-5 w-5" strokeWidth={1.75} /></span>
                <p className="text-sm/[140%] text-nav-muted"><span className="text-xl/none text-heading tabular-nums">{n(r.newPeople)}</span><br />found their first GoodDrop through you</p>
              </div>
              <div className={`${CARD} flex items-center gap-4 p-5`}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand"><Repeat className="h-5 w-5" strokeWidth={1.75} /></span>
                <p className="text-sm/[140%] text-nav-muted"><span className="text-xl/none text-heading tabular-nums">{n(r.returningPeople)}</span><br />came back and found more than one</p>
              </div>
            </div>
          )}

          <Daily r={r} />
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <Areas r={r} />
            <Hours r={r} />
          </div>
          {r.dropsLive > 0 && <p className="-mt-2 text-sm/[140%] text-nav-muted">{n(r.dropsLive)} drop{r.dropsLive === 1 ? " is" : "s are"} on the map right now.</p>}
        </>
      )}

      <p className="flex items-start gap-2 text-xs/[150%] text-nav-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" strokeWidth={1.75} />
        <span>Every finder passed GoodDollar face verification before they could collect a drop. Counts only: no one&apos;s identity or exact location is shown. Updated {updated(r.at, nowS)}.</span>
      </p>
    </div>
  );
}
