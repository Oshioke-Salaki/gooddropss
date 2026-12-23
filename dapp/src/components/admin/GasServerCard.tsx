"use client";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { Check, Copy } from "lucide-react";
import { isOwnerAddress } from "@/lib/admins";
import { useWalletSession } from "@/hooks/useWalletSession";
import type { GasDay, GasStatus } from "@/lib/gasServer/status";
import { Button, Card, ChoiceChip, Field, Hint, Input, SectionTitle, Stat, Tag } from "./ui";

type ModeName = GasStatus["mode"]["mode"];
const MODES: { id: ModeName; label: string; says: string }[] = [
  { id: "off", label: "Off", says: "Alchemy pays for everyone, as before." },
  { id: "testers", label: "Testers", says: "We pay for the wallets below. Alchemy pays for everyone else." },
  { id: "share", label: "A share", says: "We pay for the wallets below and a fixed share of players. Alchemy pays for the rest." },
  { id: "everyone", label: "Everyone", says: "We pay for every email wallet. Alchemy steps in when we can't." },
];
const WHY: Record<string, string> = {
  off: "switched off", bad_request: "not something we pay for", unverified: "not face-verified", paused: "paused players", limit: "over their daily limit", busy: "already doing something",
  stale: "out of date, asked again", reverted: "would have failed", slow_down: "too many at once", cancelled: "called off", unavailable: "we couldn't pay",
};
const n = (x: number, places = 0) => x.toLocaleString("en-US", { maximumFractionDigits: places });
/** CELO, always to 3 decimal places. */
const celo = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Our own gas server on the Health page: how it's doing, and who it pays for. */
export function GasServerCard() {
  const { address } = useAccount();
  const owner = isOwnerAddress(address);
  const session = useWalletSession(owner ? address : undefined);
  const [data, setData] = useState<GasStatus | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/gas", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setData(d); setErr("");
    } catch (e) { setErr(e instanceof Error && e.message ? e.message : "Couldn't load it. Refresh to try again."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async (mode: GasStatus["mode"]): Promise<string | null> => {
    try {
      const r = await fetch("/api/admin/gas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mode) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return d.error ?? "Couldn't save. Try again.";
      setData((cur) => (cur ? { ...cur, mode: d.mode } : cur));
      return null;
    } catch { return "Couldn't save. Try again."; }
  };
  return (
    <GasServerView
      data={data} err={err} save={owner && session.verified ? save : undefined}
      confirm={owner && !session.checking && !session.verified ? { run: () => void session.verify(), busy: session.verifying, error: session.error ?? "" } : undefined}
    />
  );
}

export function GasServerView({ data, err, save, confirm }: {
  data: GasStatus | null; err?: string;
  /** Present for the owner. Resolves to an error message, or null when saved. */
  save?: (mode: GasStatus["mode"]) => Promise<string | null>;
  confirm?: { run: () => void; busy: boolean; error?: string };
}) {
  const loading = !data && !err;
  const today = data?.days[0];
  const on = !!data && data.mode.mode !== "off";
  return (
    <Card className="mb-6">
      <div className="flex items-center gap-3 flex-wrap mb-2">
        <SectionTitle>Our gas server</SectionTitle>
        {data && (!data.ready ? <Tag>Not set up</Tag> : on ? <Tag tone="good">{MODES.find((m) => m.id === data.mode.mode)!.label}</Tag> : <Tag>Off</Tag>)}
        {data?.stuck && <Tag tone="warn">Clearing a delay</Tag>}
      </div>
      <p className="text-sm/[145%] text-nav-muted mb-5">Pays the network fee for email wallets from a wallet of our own, instead of Alchemy.</p>
      {err && <Hint text={err} tone="bad" className="mb-3" />}

      {data && !data.ready ? (
        <p className="rounded-2xl bg-surface p-4 text-sm/[145%] text-heading">
          Add GAS_WALLET_PRIVATE_KEY on Vercel, then redeploy. Use a new wallet that holds only CELO. A key that already has another job here is refused.
        </p>
      ) : (data || loading) && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat fit tone="accent" loading={loading} value={data?.celo == null ? "?" : `${celo(data.celo)} CELO`} label="In the gas wallet"
              sub={data?.daysLeft != null ? `About ${n(data.daysLeft)} ${data.daysLeft === 1 ? "day" : "days"} left` : undefined} />
            <Stat fit loading={loading} value={`${celo(data?.budget.used ?? 0)} CELO`} label="Used today" sub={data ? `Limit ${n(data.budget.max)} a day` : undefined} />
            <Stat fit loading={loading} value={n((today?.ok ?? 0) + (today?.failed ?? 0))} label="Actions today" sub={data ? `${n(data.freeToday)} with Alchemy's` : undefined} />
            <Stat fit loading={loading} value={n(data?.waiting ?? 0)} label="Under way now" />
          </div>
          {data?.level !== "ok" && data?.wallet && (
            <p className="mt-3 rounded-2xl bg-streak-bg p-4 text-sm/[145%] text-heading">
              {data.level === "empty" ? "The gas wallet is empty, so Alchemy is paying." : `The gas wallet is under ${n(data.lowCelo)} CELO.`} Send CELO to the address below.
            </p>
          )}
          {data?.wallet && <CopyAddress address={data.wallet} />}
          {data && (save ? <Switch key={JSON.stringify(data.mode)} mode={data.mode} save={save} /> : (
            <div className="mt-5 border-t border-line pt-5">
              <p className="text-sm/[145%] text-nav-muted">{MODES.find((m) => m.id === data.mode.mode)!.says}</p>
              {confirm && (
                <div className="mt-3 flex flex-col items-start gap-3">
                  <Button busy={confirm.busy} onClick={confirm.run}>{confirm.busy ? "Check your wallet…" : "Confirm with wallet to change this"}</Button>
                  {confirm.error && <Hint text={confirm.error} tone="bad" />}
                </div>
              )}
            </div>
          ))}
          {data && <Days days={data.days} />}
        </>
      )}
    </Card>
  );
}

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* blocked */ }
  };
  const Icon = copied ? Check : Copy;
  return (
    <button type="button" onClick={copy} className="mt-3 w-full flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3 text-left cursor-pointer hover:bg-nav-controls motion-safe:transition-colors">
      <span className="text-sm/[140%] text-heading break-all">{address}</span>
      <span className="inline-flex items-center gap-1.5 text-sm/none text-brand shrink-0"><Icon className="w-4 h-4" />{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function Switch({ mode, save }: { mode: GasStatus["mode"]; save: (m: GasStatus["mode"]) => Promise<string | null> }) {
  const [pick, setPick] = useState<ModeName>(mode.mode);
  const [share, setShare] = useState(String(mode.share));
  const [testers, setTesters] = useState(mode.testers.join("\n"));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const list = testers.split(/[\s,]+/).filter(Boolean);
  const pct = Number(share);
  const changed = pick !== mode.mode || (pick === "share" && pct !== mode.share) || list.join() !== mode.testers.join();
  const valid = pick !== "share" || (Number.isInteger(pct) && pct >= 1 && pct <= 99);
  const go = async (next: ModeName) => {
    setBusy(true); setErr("");
    // Turning it off must work whatever is typed in the boxes.
    const e = await save(next === "off" ? { ...mode, mode: "off" } : { mode: next, share: valid && share ? pct : mode.share, testers: list });
    setBusy(false);
    if (e) setErr(e);
  };
  return (
    <div className="mt-5 border-t border-line pt-5">
      <p className="text-sm/none text-heading mb-3">Who we pay for</p>
      <div className="flex flex-wrap gap-2">
        {MODES.map((m) => <ChoiceChip key={m.id} on={pick === m.id} disabled={busy} onClick={() => { setPick(m.id); setErr(""); }}>{m.label}</ChoiceChip>)}
      </div>
      <p className="mt-3 text-sm/[145%] text-nav-muted">{MODES.find((m) => m.id === pick)!.says}</p>
      {pick === "share" && (
        <div className="mt-4 max-w-[220px]">
          <Field label="Percent of players"><Input inputMode="numeric" value={share} onChange={(e) => setShare(e.target.value.replace(/\D/g, "").slice(0, 2))} /></Field>
        </div>
      )}
      {(pick === "testers" || pick === "share") && (
        <div className="mt-4">
          <Field label="Tester wallets, one per line">
            <textarea value={testers} onChange={(e) => setTesters(e.target.value)} rows={3} spellCheck={false}
              className="w-full rounded-2xl bg-surface px-4 py-3 text-sm/[150%] text-heading border border-transparent outline-none focus:border-brand resize-y" />
          </Field>
        </div>
      )}
      <div className="mt-4 flex items-center gap-3 flex-wrap">
        <Button variant="primary" busy={busy} disabled={!changed || !valid} onClick={() => go(pick)}>{busy ? "Saving…" : "Save"}</Button>
        {mode.mode !== "off" && pick !== "off" && <Button variant="danger" disabled={busy} onClick={() => go("off")}>Turn off now</Button>}
        {err && <p role="alert" className="text-sm/[140%] text-danger">{err}</p>}
      </div>
    </div>
  );
}

function Days({ days }: { days: GasDay[] }) {
  const busy = days.filter((d) => d.ok || d.failed || d.empty || d.celo || Object.keys(d.refused).length);
  if (!busy.length) return null;
  return (
    <div className="mt-5 border-t border-line pt-5">
      <p className="text-sm/none text-heading mb-1">Last 7 days</p>
      <ul className="divide-y divide-line">
        {busy.map((d) => {
          const ran = d.ok + d.failed;
          const no = Object.entries(d.refused).sort((a, b) => b[1] - a[1]);
          return (
            <li key={d.day} className="py-3">
              <div className="flex items-baseline justify-between gap-3 text-sm/[140%]">
                <span className="text-heading">{dayName(d.day)}</span>
                <span className="text-heading tabular-nums">{celo(d.celo)} CELO</span>
              </div>
              <p className="text-sm/[145%] text-nav-muted">
                {n(ran)} {ran === 1 ? "action" : "actions"}{d.failed > 0 && `, ${n(d.failed)} failed`}{ran > 0 && `, ${celo(d.celo / ran)} CELO each on average`}
              </p>
              {no.length > 0 && (
                <p className="text-xs/[145%] text-nav-muted mt-1">Turned away: {no.map(([k, v]) => `${n(v)} ${WHY[k] ?? k}`).join(", ")}</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
