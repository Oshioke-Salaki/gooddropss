"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, UserX } from "lucide-react";
import { AdminPage, Button, Card, EmptyState, Field, Hint, Input, RowsSkeleton, SectionTitle, Tag, timeAgo } from "@/components/admin/ui";
import { SharedConnections } from "@/components/admin/SharedConnections";
import { shortAddr } from "@/lib/utils";

interface Paused {
  root: string;
  username: string | null;
  at: number | null;
  reason: string | null;
  claims: number;
  claimedG: number;
  lastClaimAt: number | null;
  wallets: number;
}

export default function AdminPausedPage() {
  const [players, setPlayers] = useState<Paused[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [who, setWho] = useState("");
  const [reason, setReason] = useState("Faked GPS location to claim drops");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [unpausing, setUnpausing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const res = await fetch("/api/admin/paused", { cache: "no-store" });
      if (!res.ok) { setErr(res.status === 401 ? "Not authorised." : "Couldn't load paused players."); return; }
      setPlayers((await res.json()).players);
    } catch { setErr("Couldn't load paused players."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function post(body: object) {
    const res = await fetch("/api/admin/paused", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? "Couldn't save. Try again.");
    return j;
  }

  async function pause(e: React.FormEvent) {
    e.preventDefault();
    if (!who.trim() || saving) return;
    setSaving(true); setNote(null);
    try {
      await post({ action: "pause", who, reason });
      setNote({ text: `Paused ${who.trim().startsWith("0x") ? shortAddr(who.trim()) : "@" + who.trim().replace(/^@/, "")}.`, tone: "ok" });
      setWho("");
      await load();
    } catch (e) { setNote({ text: (e as Error).message, tone: "bad" }); }
    finally { setSaving(false); }
  }

  async function unpause(root: string) {
    setUnpausing(root); setNote(null);
    try { await post({ action: "unpause", root }); setConfirming(null); await load(); setNote({ text: "Unpaused. They can claim and send again.", tone: "ok" }); }
    catch (e) { setNote({ text: (e as Error).message, tone: "bad" }); }
    finally { setUnpausing(null); }
  }

  return (
    <AdminPage
      title={<>Paused players {players && players.length > 0 && <Tag tone="bad">{players.length} paused</Tag>}</>}
      subtitle="Players paused for proven cheating, such as faking their location. On all their linked wallets, they can't claim, hide drops, pay, send or withdraw G$ in the app. They earn no competition points and don't show in Rankings. They can still take back their own expired drops. Nothing is announced; they see a short message only when they try. We can't freeze G$ in a wallet they use outside GoodDrops."
      actions={<Button onClick={load} busy={loading} aria-label="Refresh">{!loading && <RefreshCw className="w-4 h-4" strokeWidth={2} />} Refresh</Button>}
    >
      <SharedConnections onPause={async (root, why) => { await post({ action: "pause", who: root, reason: why }); await load(); }} />

      <Card className="mb-6">
        <SectionTitle>Pause a player</SectionTitle>
        <form onSubmit={pause} className="grid gap-4 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end mt-4">
          <Field label="Username or wallet">
            <Input value={who} onChange={(e) => setWho(e.target.value)} placeholder="@username or 0x…" autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Reason">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          </Field>
          <Button type="submit" variant="danger" busy={saving} disabled={!who.trim() || !reason.trim()}>Pause</Button>
        </form>
        <Hint text={note?.text} tone={note?.tone} className="mt-3" />
      </Card>

      {err ? (
        <Card><p className="text-sm text-danger">{err}</p></Card>
      ) : loading && !players ? (
        <RowsSkeleton count={3} />
      ) : !players?.length ? (
        <Card><EmptyState icon={UserX} title="Nobody is paused" body="Players you pause will show here." /></Card>
      ) : (
        <div className="flex flex-col gap-3">
          {players.map((p) => (
            <Card key={p.root} className="!p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/hunter/${p.root}`} className="text-lg/none text-heading hover:underline">
                    {p.username ? `@${p.username}` : shortAddr(p.root)}
                  </Link>
                  <p className="text-xs/none text-nav-muted mt-2 font-mono break-all">{p.root}</p>
                </div>
                {confirming === p.root ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-nav-muted">Let them claim and send again?</span>
                    <Button size="sm" variant="quiet" onClick={() => setConfirming(null)}>Cancel</Button>
                    <Button size="sm" variant="dark" busy={unpausing === p.root} onClick={() => unpause(p.root)}>Unpause</Button>
                  </div>
                ) : (
                  <Button size="sm" onClick={() => setConfirming(p.root)}>Unpause</Button>
                )}
              </div>
              <p className="text-sm/[140%] text-heading mt-4">{p.reason ?? "No reason recorded."}</p>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-sm/none">
                <div><dt className="text-nav-muted text-xs mb-1.5">Paused</dt><dd className="text-heading">{p.at ? timeAgo(p.at) : "Not recorded"}</dd></div>
                <div><dt className="text-nav-muted text-xs mb-1.5">Claims, all time</dt><dd className="text-heading tabular-nums">{p.claims.toLocaleString()}</dd></div>
                <div><dt className="text-nav-muted text-xs mb-1.5">G$ claimed</dt><dd className="text-heading tabular-nums">{p.claimedG.toLocaleString()}</dd></div>
                <div><dt className="text-nav-muted text-xs mb-1.5">Last claim</dt><dd className="text-heading">{p.lastClaimAt ? timeAgo(p.lastClaimAt) : "None"}{p.wallets > 1 ? ` · ${p.wallets} wallets` : ""}</dd></div>
              </dl>
            </Card>
          ))}
        </div>
      )}
    </AdminPage>
  );
}
