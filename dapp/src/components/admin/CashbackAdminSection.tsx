"use client";
import { useCallback, useEffect, useState } from "react";
import { Coins } from "lucide-react";
import { Button, Card, EmptyState, Hint, RowsSkeleton, SectionTitle, Tag, timeAgo } from "@/components/admin/ui";

// Shop cashback for admins: every shop's offer with its money position, and a
// pause that the shop can't undo. Shares the seeding wallet with always-on drops.

interface Row {
  spotId: string; shopName: string; status: "active" | "paused" | "ended"; pausedBy: "owner" | "admin" | null;
  percent: number; capG: number; monthlyBudgetG: number;
  paidOutG: number; liveG: number; heldG: number; lastAt: number | null;
}
type Act = "pause" | "resume" | "end";
const g = (n: number) => `${Math.round(n).toLocaleString("en")} G$`;
const STATUS: Record<Row["status"], { label: string; tone: "good" | "muted" }> = {
  active: { label: "Running", tone: "good" }, paused: { label: "Paused", tone: "muted" }, ended: { label: "Off", tone: "muted" },
};

export function CashbackAdminSection() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [hint, setHint] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);

  const load = useCallback(async () => {
    try {
      const j = await fetch("/api/admin/cashback", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject()));
      setRows(j.rows); setError(false);
    } catch { setError(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(spotId: string, action: Act) {
    setBusy(`${spotId}:${action}`); setHint(null);
    try {
      const r = await fetch("/api/admin/cashback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spotId, action }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setHint({ text: j.error ?? "That didn't work.", tone: "bad" }); return; }
      setHint({ text: "Saved.", tone: "ok" });
      await load();
    } catch { setHint({ text: "No connection.", tone: "bad" }); } finally { setBusy(null); }
  }

  return (
    <div className="mt-10">
      <SectionTitle>Shop cashback ({rows?.length ?? 0})</SectionTitle>
      <Hint text={hint?.text} tone={hint?.tone} className="mb-3" />
      {error && !rows ? (
        <Card><p className="text-sm/[140%] text-danger">Couldn&apos;t load cashback. <button type="button" className="underline" onClick={() => load()}>Try again</button></p></Card>
      ) : !rows ? <RowsSkeleton /> : rows.length === 0 ? (
        <EmptyState icon={Coins} title="No shop gives cashback yet" />
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((r) => (
            <Card key={r.spotId}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base/none text-heading truncate">{r.shopName}</p>
                  <p className="mt-2 text-sm/[140%] text-nav-muted">
                    {r.percent}% back, up to {g(r.capG)} · budget {g(r.monthlyBudgetG)} a month
                  </p>
                  <p className="mt-1 text-sm/[140%] text-nav-muted">
                    Collected {g(r.paidOutG)} · waiting {g(r.liveG)} · held {g(r.heldG)}{r.lastAt ? ` · last activity ${timeAgo(r.lastAt)}` : ""}
                  </p>
                </div>
                <Tag tone={STATUS[r.status].tone}>{STATUS[r.status].label}{r.pausedBy === "admin" ? " by admin" : ""}</Tag>
              </div>
              {r.status !== "ended" && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {r.status === "active"
                    ? <Button size="sm" busy={busy === `${r.spotId}:pause`} onClick={() => act(r.spotId, "pause")}>Pause</Button>
                    : <Button size="sm" busy={busy === `${r.spotId}:resume`} onClick={() => act(r.spotId, "resume")}>Resume</Button>}
                  <Button size="sm" busy={busy === `${r.spotId}:end`} onClick={() => { if (window.confirm(`Turn off cashback for ${r.shopName}? Held G$ goes back to the shop.`)) void act(r.spotId, "end"); }}>Turn off</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
