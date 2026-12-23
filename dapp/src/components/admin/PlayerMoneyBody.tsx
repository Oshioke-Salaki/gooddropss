"use client";
import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Button, Card, EmptyState, Hint, Input, RowsSkeleton, SectionTitle, Tag, timeAgo } from "@/components/admin/ui";
import { PlayerMoneyReport } from "@/components/admin/PlayerMoneyReport";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import type { MoneyReport, SentRow } from "@/lib/playerMoney/report";
import { shortAddr } from "@/lib/utils";

export const gText = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2 })} G$`;

const API = "/api/admin/player-money";

export function PlayerMoneyBody() {
  const [who, setWho] = useState("");
  const [report, setReport] = useState<MoneyReport | null>(null);
  const [sent, setSent] = useState<SentRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const check = useCallback(async (player: string, from?: string) => {
    if (!player.trim()) return;
    setBusy(true); setError("");
    if (!from) setReport(null);
    try {
      const r = await fetch(`${API}?${new URLSearchParams({ who: player.trim(), ...(from ? { from } : {}) })}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setReport(d);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't check this player. Try again.");
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    fetch(API, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { sent: [] })).catch(() => ({ sent: [] }))
      .then((d: { sent: SentRow[] }) => { if (alive) setSent(d.sent); });
    return () => { alive = false; };
  }, []);

  const open = (address: string) => { setWho(address); window.scrollTo({ top: 0 }); void check(address); };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={(e) => { e.preventDefault(); void check(who); }}>
        <div className="flex gap-2">
          <Input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Paste an address or @username" aria-label="Player's address or username"
            autoComplete="off" autoCapitalize="none" spellCheck={false} className="!bg-white !border-line focus:!border-brand" />
          <Button type="submit" variant="primary" busy={busy} disabled={!who.trim()} className="!h-12 shrink-0">Check</Button>
        </div>
        {error && <p role="alert" className="text-sm/[140%] text-danger mt-3 px-1">{error}</p>}
      </form>

      {busy && !report && <><RowsSkeleton count={2} height="h-40" /><Hint text="Reading their G$ history. The first check of a player takes a few seconds." /></>}
      {report && <PlayerMoneyReport key={`${report.root}:${report.since?.topUp.id}`} report={report} busy={busy} onPick={(id) => void check(report.address, id)} />}

      {!report && !busy && (
        <Card>
          <SectionTitle>G$ you sent lately</SectionTitle>
          {sent === null ? <div className="mt-5"><RowsSkeleton count={4} height="h-12" /></div>
            : sent.length === 0 ? <EmptyState icon={Search} title="Nothing here yet" body="Paste a player's address above to check them." />
            : (
              <ul className="mt-3 divide-y divide-line">
                {sent.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => open(s.address)} className="w-full flex items-center gap-3 py-3 text-left cursor-pointer rounded-xl hover:bg-surface motion-safe:transition-colors px-2 -mx-2 box-content">
                      <ProfileAvatar address={s.root} size={36} username={s.username} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm/none text-heading truncate">{s.username ? `@${s.username}` : shortAddr(s.address)}</span>
                        <span className="block text-xs/none text-nav-muted mt-1.5">{timeAgo(s.ts)}</span>
                      </span>
                      {s.paused && <Tag tone="bad">Paused</Tag>}
                      <span className="text-sm/none text-heading tabular-nums">{gText(s.g)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </Card>
      )}
    </div>
  );
}
