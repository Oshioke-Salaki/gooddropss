"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, Hint, SectionTitle, Tag, timeAgo } from "@/components/admin/ui";
import type { Warning } from "@/lib/sharedConnection";
import { shortAddr } from "@/lib/utils";

// Accounts claiming in faraway places at about the same time on one internet
// connection (lib/sharedConnection). It only points them out: an admin decides.

type Players = Record<string, { username: string | null; paused: boolean }>;
const REASON = "Several accounts claiming far apart on one internet connection";
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

export function SharedConnections({ onPause }: { onPause: (who: string, reason: string) => Promise<void> }) {
  const [data, setData] = useState<{ warnings: Warning[]; players: Players } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/connections", { cache: "no-store" });
      if (!r.ok) throw new Error();
      setData(await r.json()); setError("");
    } catch { setError("Couldn't load accounts to check. Refresh to try again."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(id: string, job: () => Promise<void>) {
    setBusy(id); setError("");
    try { await job(); setConfirming(""); await load(); window.dispatchEvent(new Event("gd:connections-updated")); }
    catch (e) { setError(e instanceof Error && e.message ? e.message : "Couldn't save. Try again."); }
    finally { setBusy(""); }
  }
  const dismiss = (w: Warning) => run(w.pairs[0], async () => {
    const r = await fetch("/api/admin/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dismiss: w.pairs }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error);
  });

  if (!data?.warnings.length) return error ? <Card className="mb-6"><Hint text={error} tone="bad" /></Card> : null;
  const name = (root: string) => (data.players[root]?.username ? `@${data.players[root].username}` : shortAddr(root));

  return (
    <Card className="mb-6">
      <SectionTitle>Worth checking</SectionTitle>
      <p className="text-sm/[145%] text-nav-muted mt-2">Accounts that claimed far apart, close in time, on the same internet connection. Phone networks can put strangers on one connection, so look before you pause anyone.</p>
      {error && <Hint text={error} tone="bad" className="mt-3" />}
      <ul className="mt-3 divide-y divide-line">
        {data.warnings.map((w) => (
          <li key={w.pairs[0]} className="py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Tag tone={w.strong ? "bad" : "muted"}>{w.strong ? "Keeps happening" : "Could be chance"}</Tag>
                <p className="text-sm/[145%] text-heading mt-2.5">
                  {name(w.example.a)} and {name(w.example.b)} claimed at least {w.example.km} km apart, {w.example.mins < 1 ? "less than a minute" : `${w.example.mins} min`} apart.
                </p>
                <p className="text-xs/[145%] text-nav-muted mt-1">Seen {times(w.sightings)}, on {w.connections} {w.connections === 1 ? "connection" : "connections"}. Last seen {timeAgo(w.lastAt)}.</p>
              </div>
              <Button size="sm" variant="quiet" className="shrink-0" busy={busy === w.pairs[0]} disabled={!!busy} onClick={() => void dismiss(w)}>Looks fine</Button>
            </div>
            <ul className="mt-3 flex flex-col gap-2">
              {w.roots.map((root) => {
                const id = `${w.pairs[0]}:${root}`;
                return (
                  <li key={root} className="flex items-center justify-between gap-3 rounded-2xl bg-surface pl-4 pr-2 py-2 min-h-[52px]">
                    <Link href={`/hunter/${root}`} className="text-sm/none text-heading hover:underline truncate min-w-0 py-1">{name(root)}</Link>
                    {data.players[root]?.paused ? <Tag tone="bad" className="mr-2">Paused</Tag> : confirming === id ? (
                      <span className="flex items-center gap-1.5 shrink-0">
                        <Button size="sm" variant="quiet" onClick={() => setConfirming("")}>Cancel</Button>
                        <Button size="sm" variant="danger" busy={busy === id} disabled={!!busy} onClick={() => void run(id, () => onPause(root, REASON))}>Pause them</Button>
                      </span>
                    ) : <Button size="sm" className="shrink-0" disabled={!!busy} onClick={() => setConfirming(id)}>Pause</Button>}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}
