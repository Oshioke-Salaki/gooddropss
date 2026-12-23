"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, UserX } from "lucide-react";
import { Button, Card, SectionTitle, Stat, Tag, timeAgo } from "@/components/admin/ui";
import { gText } from "@/components/admin/PlayerMoneyBody";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import type { Opinion } from "@/lib/playerMoney/ask";
import type { MoneyReport } from "@/lib/playerMoney/report";
import { VERDICTS, type Kind, type MoneyEvent, type PlayerDrop, type SinceTopUp } from "@/lib/playerMoney/trail";
import { shortAddr } from "@/lib/utils";

const WHAT: Record<Kind, string> = {
  topup: "You sent them G$", prize: "Prize or bonus", found: "Found a drop", tookback: "Took back a drop", ubi: "Daily G$", received: "Got G$ from", app_in: "Got G$ from",
  hid: "Hid a drop", shop: "Paid", cashout: "Cashed out to a bank", sent: "Sent G$ to", team: "Sent G$ back to you", app_out: "Sent G$ to",
};
const DROP: Record<PlayerDrop["status"], { label: string; tone: "good" | "muted" }> = {
  found: { label: "Found", tone: "good" }, live: { label: "Not found yet", tone: "muted" }, tookback: { label: "Took it back", tone: "muted" }, expired: { label: "Ran out of time", tone: "muted" },
};
const who = (name: string | null, address: string) => (name ? `@${name}` : shortAddr(address));
const day = (ts: number) => new Date(ts * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** What a player did with the G$ we sent: the answer first, then the proof. */
export function PlayerMoneyReport({ report: r, busy, onPick }: { report: MoneyReport; busy: boolean; onPick: (id: string) => void }) {
  const s = r.since;
  const v = VERDICTS[s?.verdict ?? "none"];
  const profile = `/hunter/${r.root}`;
  return (
    <>
      {r.paused && (
        <div role="alert" className="rounded-2xl bg-danger/10 px-4 py-3.5 flex items-start gap-3 text-sm/[145%] text-danger">
          <UserX className="w-5 h-5 shrink-0" strokeWidth={1.9} />
          <p><span className="text-heading">This player is paused. Don&apos;t send them G$ or CELO.</span> They can&apos;t claim, send or withdraw G$ in GoodDrops. <Link href="/admin/paused" className="underline">See why</Link></p>
        </div>
      )}
      <Card>
        <div className="flex items-center gap-3">
          <a href={profile} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden className="shrink-0">
            <ProfileAvatar address={r.root} size={48} username={r.username} />
          </a>
          <div className="min-w-0 flex-1">
            <a href={profile} target="_blank" rel="noopener noreferrer" title="Open their profile in a new tab"
              className="group flex items-center gap-1.5 w-fit max-w-full text-lg/none text-heading hover:text-brand transition-colors">
              <span className="truncate py-1 -my-1 group-hover:underline underline-offset-4">{who(r.username, r.address)}</span>
              <ArrowUpRight className="w-4 h-4 shrink-0 text-nav-muted group-hover:text-brand" strokeWidth={1.9} aria-hidden />
              <span className="sr-only">(opens their profile in a new tab)</span>
            </a>
            <p className="text-xs/[140%] text-nav-muted mt-1.5">{shortAddr(r.address)}{r.wallets > 1 ? `, ${r.wallets} linked wallets counted together` : ""}</p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            {r.paused && <Tag tone="bad">Paused</Tag>}
            {!r.verified && <Tag tone="warn">Not verified</Tag>}
          </div>
        </div>
        <div className="mt-6">
          <Tag tone={v.tone} className="!text-sm/none !px-3.5 !py-2">{v.label}</Tag>
          <p className="text-base/[145%] text-heading mt-3">{v.line}</p>
          {s && <Signals s={s} />}
        </div>
        {s && !r.paused && <AskClaude address={r.address} from={s.topUp.id} />}
      </Card>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat fit value={gText(r.balanceG)} label="In their wallet now" />
        <Stat fit value={s ? gText(s.topUp.g) : "None"} label={s && s.topUp.kind !== "topup" ? "G$ being checked" : "Last G$ you sent"} sub={s ? timeAgo(s.topUp.ts) : "in the last 30 days"} />
        <Stat fit value={s ? gText(s.hidG) : "0 G$"} label="Hidden since" sub={s ? `in ${s.drops} ${s.drops === 1 ? "drop" : "drops"}` : undefined} />
        <Stat fit value={String(s?.finders ?? 0)} label="Different finders" sub={s ? `${s.dropsFound} of ${s.drops} found` : undefined} />
      </div>

      {s && <WhereItWent s={s} />}
      {r.topUps.length > 1 && <TopUps r={r} busy={busy} onPick={onPick} />}
      <Drops drops={r.drops} />
      <Activity r={r} busy={busy} onPick={onPick} />
    </>
  );
}

/** Things worth a second look, only when they're there. */
function Signals({ s }: { s: SinceTopUp }) {
  const top = s.topFinder ? who(s.topFinderName, s.topFinder) : "";
  const out = s.shopG + s.cashoutG + s.sentG + s.otherOutG, oursOut = s.ours.shopG + s.ours.movedOutG;
  const lines = [
    out >= s.topUp.g && oursOut < 0.5 * s.topUp.g && `They spent or moved out ${gText(out)}, but their own G$ covered ${oursOut > 0 ? "most of it" : "all of it"}.`,
    s.dropsFound >= 3 && s.topFinderShare >= 0.5 && `${top} found ${Math.round(s.topFinderShare * 100)}% of their drops.`,
    s.dropsFound >= 3 && s.topFinderShare >= 0.5 && s.foundFromTopFinderG > 0 && `They found ${gText(s.foundFromTopFinderG)} in drops hidden by ${top}, so G$ may be going back and forth.`,
    s.backFromFindersG > 0 && `People who found their drops sent them ${gText(s.backFromFindersG)}.`,
    s.forOne > 0 && `${s.forOne} of their ${s.drops} drops ${s.forOne === 1 ? "was" : "were"} for one person only.`,
  ].filter((x): x is string => !!x);
  if (!lines.length) return null;
  return <ul className="mt-3 flex flex-col gap-1.5 list-disc pl-5 text-sm/[145%] text-nav-muted">{lines.map((l) => <li key={l}>{l}</li>)}</ul>;
}

const DECISION: Record<Opinion["decision"], { label: string; tone: "good" | "warn" | "bad" }> = {
  send: { label: "Fine to send more", tone: "good" }, wait: { label: "Wait for now", tone: "warn" }, dont_send: { label: "Don't send more yet", tone: "bad" },
};

function AskClaude({ address, from }: { address: string; from: string }) {
  const [o, setO] = useState<Opinion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function ask() {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/admin/player-money/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ who: address, from }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setO(d);
    } catch (e) { setError(e instanceof Error && e.message ? e.message : "Claude didn't answer. Try again."); }
    finally { setBusy(false); }
  }
  if (!o) {
    return (
      <div className="mt-5">
        <Button variant="dark" busy={busy} onClick={() => void ask()}>{busy ? "Claude is reading…" : "Ask Claude"}</Button>
        {error && <p role="alert" className="text-sm/[140%] text-danger mt-3">{error}</p>}
      </div>
    );
  }
  return (
    <div className="mt-6 rounded-2xl bg-surface p-4 lg:p-5">
      <div className="flex items-center gap-2.5 flex-wrap"><p className="text-sm/none text-nav-muted">Claude says</p><Tag tone={DECISION[o.decision].tone}>{DECISION[o.decision].label}</Tag></div>
      <p className="text-base/[145%] text-heading mt-3 break-words">{o.summary}</p>
      <ul className="mt-3 flex flex-col gap-1.5 list-disc pl-5 text-sm/[145%] text-heading break-words">{o.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
      {o.check && <p className="text-sm/[145%] text-heading mt-3 break-words"><span className="text-nav-muted">Before you decide: </span>{o.check}</p>}
      <p className="text-xs/[140%] text-nav-muted mt-4">Claude only sees amounts and times, and it can be wrong. You decide.</p>
    </div>
  );
}

function WhereItWent({ s }: { s: SinceTopUp }) {
  const rows = [
    { label: "Hidden in drops", g: s.hidG, brand: true },
    { label: "Paid at shops", g: s.shopG }, { label: "Cashed out to a bank", g: s.cashoutG }, { label: "Sent to other players", g: s.sentG },
    { label: "Sent to wallets we don't know", g: s.otherOutG }, { label: "Sent back to you", g: s.returnedG },
  ].filter((x) => x.g > 0 || x.brand);
  const max = Math.max(...rows.map((x) => x.g), 1);
  return (
    <Card>
      <SectionTitle>Where G$ went since then</SectionTitle>
      <ul className="mt-5 flex flex-col gap-4">
        {rows.map((x) => (
          <li key={x.label}>
            <div className="flex justify-between gap-3 text-sm/none"><span className="text-heading">{x.label}</span><span className="text-heading tabular-nums">{gText(x.g)}</span></div>
            <div className="mt-2 h-2 rounded-full bg-surface overflow-hidden"><div className={`h-full rounded-full ${x.brand ? "bg-brand" : "bg-streak"}`} style={{ width: `${(x.g / max) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      <p className="text-sm/[145%] text-nav-muted mt-5">They already had {gText(s.heldBeforeG)} when yours arrived, and got {gText(s.earnedG)} more since. So this can add up to more than you sent.</p>
    </Card>
  );
}

function TopUps({ r, busy, onPick }: { r: MoneyReport; busy: boolean; onPick: (id: string) => void }) {
  const total = r.topUps.reduce((t, x) => t + x.g, 0);
  const list = useMore(r.topUps, 4);
  return (
    <Card>
      <SectionTitle>All the G$ you sent them</SectionTitle>
      <p className="text-sm/[140%] text-nav-muted mt-2">{gText(total)} in {r.topUps.length} transfers in the last few weeks, prizes included.</p>
      <ul className="mt-3 divide-y divide-line">
        {list.shown.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0"><span className="block text-sm/none text-heading tabular-nums">{gText(t.g)}</span><span className="block text-xs/none text-nav-muted mt-1.5">{day(t.ts)}</span></span>
            <CheckFrom id={t.id} now={r.since?.topUp.id} busy={busy} onPick={onPick} />
          </li>
        ))}
      </ul>
      {list.more}
    </Card>
  );
}

function Drops({ drops }: { drops: PlayerDrop[] }) {
  const list = useMore(drops, 6);
  return (
    <Card>
      <SectionTitle>Drops they hid</SectionTitle>
      {drops.length === 0 ? <p className="text-sm/[140%] text-nav-muted mt-3">They haven&apos;t hidden a drop yet.</p> : (
        <ul className="mt-3 divide-y divide-line">
          {list.shown.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block text-sm/none text-heading tabular-nums">{gText(d.g)}</span>
                <span className="block text-xs/[140%] text-nav-muted mt-1 truncate">{day(d.createdAt)}{d.finder ? `, found by ${who(d.finderName, d.finder)}` : ""}{d.forOne ? ", for one person" : ""}</span>
              </span>
              <Tag tone={DROP[d.status].tone}>{DROP[d.status].label}</Tag>
            </li>
          ))}
        </ul>
      )}
      {list.more}
    </Card>
  );
}

function Activity({ r, busy, onPick }: { r: MoneyReport; busy: boolean; onPick: (id: string) => void }) {
  const list = useMore(r.events, 10);
  return (
    <Card>
      <SectionTitle>Recent activity</SectionTitle>
      <p className="text-sm/[140%] text-nav-muted mt-2">Every G$ that moved since {day(r.from)}.</p>
      {r.events.length === 0 && <p className="text-sm/[140%] text-heading mt-3">No G$ moved in this time.</p>}
      <ul className="mt-3 divide-y divide-line">
        {list.shown.map((e) => (
          <li key={e.id} className="flex items-center gap-3 py-3">
            <span className="w-9 h-9 shrink-0 rounded-full bg-surface flex items-center justify-center text-heading">{e.dir === "in" ? <ArrowDownLeft size={16} strokeWidth={1.75} /> : <ArrowUpRight size={16} strokeWidth={1.75} />}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm/[130%] text-heading truncate">{title(e)}</span>
              <span className="block text-xs/none text-nav-muted mt-1">{day(e.ts)}</span>
            </span>
            <span className="flex flex-col items-end gap-1.5 shrink-0">
              <span className="text-sm/none text-heading tabular-nums">{e.dir === "in" ? "+" : "-"}{gText(e.g)}</span>
              {(e.kind === "topup" || e.kind === "app_in" || e.kind === "received") && <CheckFrom id={e.id} now={r.since?.topUp.id} busy={busy} onPick={onPick} />}
            </span>
          </li>
        ))}
      </ul>
      {list.more}
    </Card>
  );
}

function title(e: MoneyEvent): string {
  if (e.kind === "shop") return `${WHAT.shop} ${e.name}`;
  if (e.kind === "sent" || e.kind === "received") return `${WHAT[e.kind]} ${who(e.name, e.who)}`;
  if (e.kind === "app_in" || e.kind === "app_out") return `${WHAT[e.kind]} ${e.name ?? shortAddr(e.who)}`;
  return WHAT[e.kind];
}

function CheckFrom({ id, now, busy, onPick }: { id: string; now?: string; busy: boolean; onPick: (id: string) => void }) {
  if (id === now) return <span className="text-xs/none text-nav-muted">Checking from here</span>;
  return <button type="button" disabled={busy} onClick={() => onPick(id)} className="text-xs/none text-brand cursor-pointer hover:underline disabled:opacity-50 py-1">Check from here</button>;
}

function useMore<T>(all: T[], first: number) {
  const [n, setN] = useState(first);
  return { shown: all.slice(0, n), more: all.length > n ? <Button size="sm" variant="quiet" className="mt-3" onClick={() => setN(n + 20)}>Show more</Button> : null };
}
