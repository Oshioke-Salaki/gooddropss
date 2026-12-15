"use client";
import { useCallback, useEffect, useState } from "react";
import { Repeat, ExternalLink, BarChart3 } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { ImpactReport } from "@/components/alwaysOn/ImpactReport";
import type { AonReport } from "@/lib/alwaysOn/report";
import { track } from "@/lib/analytics";
import { AdminPage, Button, Card, EmptyState, Hint, Input, RowsSkeleton, SectionTitle, Stat, Tag, timeAgo } from "@/components/admin/ui";
import { CampaignDisc } from "@/components/CampaignDisc";
import { shortAddr } from "@/lib/utils";
import { resolveArea, type AonCampaign } from "@/lib/alwaysOn/config";
import { statusLine, type AonView } from "@/lib/alwaysOn/view";
import type { Health } from "@/lib/alwaysOn/store";
import { CashbackAdminSection } from "@/components/admin/CashbackAdminSection";

// Always-on sponsored drops: review new campaigns, watch the running ones, and
// see the engine's last health record (why it stopped, if it did).

type Act = "approve" | "reject" | "pause" | "resume" | "end";
const QUICK_REASONS = ["Name or words aren't suitable", "Logo link doesn't load", "Areas don't match the business", "Budget looks unrealistic"];
const g = (n: number) => `${Math.round(n).toLocaleString("en")} G$`;
const weiG = (w: string) => g(Number(BigInt(w || "0") / 10n ** 18n));
const STATUS: Record<AonCampaign["status"], { label: string; tone: "good" | "warn" | "bad" | "muted" | "dark" }> = {
  pending: { label: "Waiting for review", tone: "warn" },
  active: { label: "Running", tone: "good" },
  paused: { label: "Paused", tone: "muted" },
  ended: { label: "Ended", tone: "muted" },
  rejected: { label: "Turned down", tone: "bad" },
};

/** Any campaign's impact report, as the sponsor sees it, plus its share link if they made one. */
function ReportSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<{ report: AonReport; shareToken: string | null } | null>(null);
  const [err, setErr] = useState(false);
  const [tryN, setTryN] = useState(0);
  useEffect(() => { track("aon_report_opened", { surface: "admin" }); }, []);
  useEffect(() => {
    let live = true;
    setErr(false);
    fetch(`/api/admin/aon/report?id=${id}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { if (live) setData(j); }).catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [id, tryN]);
  return (
    <Sheet title="Impact report" onClose={onClose} width={1000}>
      <div className="pb-4">
        {err && !data ? (
          <p className="text-sm/[140%] text-danger">Couldn&apos;t load the report. <button type="button" className="underline" onClick={() => setTryN((x) => x + 1)}>Try again</button></p>
        ) : !data ? <RowsSkeleton /> : (
          <>
            {data.shareToken && (
              <p className="mb-4 text-sm/[140%] text-nav-muted">Shared by the sponsor: <a className="underline" href={`/impact/${data.shareToken}`} target="_blank" rel="noreferrer">open the shared page</a></p>
            )}
            <ImpactReport r={data.report} nowS={Math.floor(Date.now() / 1000)} />
          </>
        )}
      </div>
    </Sheet>
  );
}

function Row({ v, busy, onAct }: { v: AonView; busy: string | null; onAct: (id: string, a: Act, note?: string) => void }) {
  const [report, setReport] = useState(false);
  const c = v.campaign;
  const [note, setNote] = useState("");
  const areas = c.areas.map((a) => resolveArea(a)?.label).filter(Boolean).join(", ");
  const b = (a: Act) => busy === `${c.id}:${a}`;
  return (
    <Card>
      <div className="flex items-start gap-3">
        <CampaignDisc campaign={{ id: c.id, name: c.name, description: c.description, color: c.color, logo: c.logo, ownerAddress: c.sponsor, createdAt: c.createdAt }} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-base/none text-heading">{c.name}</p>
            <Tag tone={STATUS[c.status].tone}>{STATUS[c.status].label}{c.pausedBy ? ` (${c.pausedBy === "admin" ? "by us" : "by sponsor"})` : ""}</Tag>
          </div>
          <p className="mt-2 text-sm/[140%] text-nav-muted">
            <a href={`https://celoscan.io/address/${c.sponsor}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-heading">
              {shortAddr(c.sponsor)} <ExternalLink className="h-3 w-3" />
            </a>{" · "}updated {timeAgo(c.updatedAt)}
          </p>
        </div>
      </div>
      {c.description && <p className="mt-4 text-sm/[140%] text-heading">{c.description}</p>}
      {c.logo && <p className="mt-2 truncate text-xs/none text-nav-muted">Logo: <a className="underline" href={c.logo} target="_blank" rel="noreferrer">{c.logo}</a></p>}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm/[140%] sm:grid-cols-3">
        <div><dt className="text-nav-muted">Areas</dt><dd className="text-heading">{areas}</dd></div>
        <div><dt className="text-nav-muted">Hours</dt><dd className="text-heading">{c.startHour}:00 to {c.endHour}:00, {c.days.length} days</dd></div>
        <div><dt className="text-nav-muted">Drops</dt><dd className="text-heading">{g(c.minDropG)} to {g(c.maxDropG)}, {c.maxLive} at once</dd></div>
        <div><dt className="text-nav-muted">Per day / total</dt><dd className="text-heading">{g(c.dailyCapG)} / {g(c.totalBudgetG)}</dd></div>
        <div><dt className="text-nav-muted">Found / live / held</dt><dd className="text-heading">{g(v.money.spentG)} / {g(v.money.liveG)} / {g(v.money.heldG)}</dd></div>
        <div><dt className="text-nav-muted">Last run</dt><dd className="text-heading">{v.plan ? `${v.plan.code}, ${timeAgo(v.plan.at)}` : "not yet"}</dd></div>
      </dl>
      {c.note && <p className="mt-3 text-sm/[140%] text-nav-muted">Note to sponsor: {c.note}</p>}
      <div className="mt-5 flex flex-col gap-3">
        {(c.status === "pending" || c.status === "active") && (
          <>
            <div className="flex flex-wrap gap-2">
              {QUICK_REASONS.map((r) => <button key={r} type="button" onClick={() => setNote(r)} className="h-8 cursor-pointer rounded-full bg-surface px-3 text-xs/none text-heading hover:bg-line">{r}</button>)}
            </div>
            <Input aria-label="Note to the sponsor" placeholder={c.status === "pending" ? "Why it's turned down (the sponsor sees this)" : "Why it's paused (optional, the sponsor sees this)"} value={note} onChange={(e) => setNote(e.target.value.slice(0, 280))} />
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {c.status === "pending" && <>
            <Button variant="primary" busy={b("approve")} onClick={() => onAct(c.id, "approve")}>Approve</Button>
            <Button variant="danger" busy={b("reject")} disabled={!note.trim()} onClick={() => onAct(c.id, "reject", note)}>Turn down</Button>
          </>}
          {c.status === "active" && <Button busy={b("pause")} onClick={() => onAct(c.id, "pause", note)}>Pause</Button>}
          {c.status === "paused" && <Button busy={b("resume")} onClick={() => onAct(c.id, "resume")}>Resume</Button>}
          {c.status !== "pending" && <Button variant="quiet" onClick={() => setReport(true)}><BarChart3 className="h-4 w-4" /> Report</Button>}
          {c.status !== "ended" && c.status !== "pending" && <Button variant="quiet" busy={b("end")} onClick={() => { if (window.confirm(`End ${c.name}? Everything not found goes back to the sponsor.`)) onAct(c.id, "end", note); }}>End and refund</Button>}
        </div>
      </div>
      {report && <ReportSheet id={c.id} onClose={() => setReport(false)} />}
    </Card>
  );
}

export function AonAdminBody() {
  const [views, setViews] = useState<AonView[] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [hint, setHint] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);

  const load = useCallback(async () => {
    try {
      const j = await fetch("/api/admin/aon", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject()));
      setViews(j.campaigns); setHealth(j.health ?? null); setError(false);
    } catch { setError(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function onAct(id: string, action: Act, note?: string) {
    setBusy(`${id}:${action}`); setHint(null);
    try {
      const r = await fetch("/api/admin/aon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, note }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setHint({ text: j.error ?? "That didn't work.", tone: "bad" }); return; }
      setViews((xs) => (xs ?? []).map((x) => (x.campaign.id === id ? j.campaign : x)));
      setHint({ text: "Saved.", tone: "ok" });
      window.dispatchEvent(new Event("gd:aon-updated"));
    } catch { setHint({ text: "No connection.", tone: "bad" }); }
    finally { setBusy(null); }
  }

  const review = (views ?? []).filter((v) => v.campaign.status === "pending");
  const rest = (views ?? []).filter((v) => v.campaign.status !== "pending");
  const stale = health ? Math.floor(Date.now() / 1000) - health.at > 30 * 60 : false;

  return (
    <AdminPage title="Always on" subtitle="Sponsors' self-running drop campaigns. New ones and edits to what hunters see wait here for review.">
      <SectionTitle>Seeding wallet</SectionTitle>
      {health ? (
        <>
          {(!health.ready || stale) && (
            <Card className="mb-3 border border-danger/30">
              <p className="text-sm/[140%] text-danger">{stale ? `No run for ${timeAgo(health.at)}. Check the cron.` : health.blocked}</p>
            </Card>
          )}
          <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat value={health.ready ? "Running" : "Stopped"} label="Money moves" tone={health.ready ? "accent" : "default"} />
            <Stat value={`${(Number(BigInt(health.celoWei || "0") / 10n ** 15n) / 1000).toFixed(2)}`} label="CELO for network costs" sub="Stops below 1" fit />
            <Stat value={weiG(health.gBalanceWei)} label="G$ in wallet" sub={`Records say ${weiG(health.heldSumWei)}`} fit />
            <Stat value={timeAgo(health.at)} label="Last run" sub={shortAddr(health.seeder)} />
          </div>
        </>
      ) : (
        <Card className="mb-8"><p className="text-sm/[140%] text-nav-muted">No run yet. The engine runs every 10 minutes once the seeding wallet is set up.</p></Card>
      )}

      <Hint text={hint?.text} tone={hint?.tone} className="mb-3" />
      {error && !views ? (
        <Card><p className="text-sm/[140%] text-danger">Couldn&apos;t load campaigns. <button type="button" className="underline" onClick={() => load()}>Try again</button></p></Card>
      ) : !views ? <RowsSkeleton /> : (
        <>
          <SectionTitle>Waiting for review ({review.length})</SectionTitle>
          {review.length === 0 ? <div className="mb-8"><EmptyState icon={Repeat} title="Nothing to review" /></div> : (
            <div className="mb-8 flex flex-col gap-3">{review.map((v) => <Row key={v.campaign.id} v={v} busy={busy} onAct={onAct} />)}</div>
          )}
          <SectionTitle>All campaigns ({rest.length})</SectionTitle>
          <div className="flex flex-col gap-3">
            {rest.map((v) => <div key={v.campaign.id}><Row v={v} busy={busy} onAct={onAct} /><p className="mt-2 px-2 text-xs/none text-nav-muted">Sponsor sees: {statusLine(v).text}</p></div>)}
          </div>
        </>
      )}
      <CashbackAdminSection />
    </AdminPage>
  );
}
