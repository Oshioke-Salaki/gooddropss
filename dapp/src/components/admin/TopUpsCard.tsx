"use client";
import { useEffect, useState } from "react";
import { ArrowDownToLine } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { formatNaira } from "@/lib/goodcash";
import { Card, EmptyState, Hint, SectionTitle, Stat, Tag, timeAgo } from "./ui";
import { loadMoney } from "./moneyData";

// Money in: naira people paid from their own bank and got as G$ in their wallet
// (GoodCash top-ups). Counted once, when GoodCash says the G$ was delivered.

interface Row { id: string; wallet: string; username?: string | null; avatar?: string | null; amountNaira: number; deliveredAt: string | null; createdAt: string; txHash: string | null }
interface TopUps { enabled: boolean; why: "missing_key" | "mode_mismatch" | "off" | null; count: number; naira: number; people: number; recent: Row[] }

const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 0 });
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const WHY: Record<string, string> = {
  missing_key: "Set NEXT_PUBLIC_GOODCASH_PK on Vercel to our GoodCash publishable key (gc_pk_live_…) and redeploy. GoodCash must also list https://www.gooddrops.xyz as an allowed site.",
  mode_mismatch: "The publishable key and the secret key are different modes (one live, one test). Use the live publishable key.",
  off: "Add money is off.",
};

export function TopUpsCard() {
  const [data, setData] = useState<TopUps | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    loadMoney<{ topUps?: TopUps }>()
      .then((d) => { if (alive) setData(d.topUps ?? null); })
      .catch(() => { if (alive) setErr("Couldn't load money added. Refresh to try again."); });
    return () => { alive = false; };
  }, []);

  const loading = !data && !err;
  const avg = data && data.count ? data.naira / data.count : 0;

  return (
    <Card className="mb-6">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
        <SectionTitle>Money added with naira</SectionTitle>
        {data && <Tag tone={data.enabled ? "good" : "warn"}>{data.enabled ? "Add money is on" : "Add money is off"}</Tag>}
      </div>
      <p className="text-sm/[145%] text-nav-muted mb-5">
        Naira people paid from their own bank and received as G$ in their wallet, through GoodCash. Counted when the G$ arrives.
      </p>
      <Hint text={err} tone="bad" className="mb-3" />
      {data && !data.enabled && data.why && <Hint text={WHY[data.why]} tone="bad" className="mb-4" />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat fit className="col-span-2 lg:col-span-1" tone="accent" loading={loading} value={formatNaira(data?.naira ?? 0)} label="Naira added" />
        <Stat fit loading={loading} value={n(data?.count ?? 0)} label="Top-ups" />
        <Stat fit loading={loading} value={n(data?.people ?? 0)} label="People" />
        <Stat fit loading={loading} value={formatNaira(avg)} label="Average top-up" />
      </div>

      {data && (
        data.recent.length === 0 ? (
          <div className="mt-6">
            <EmptyState icon={ArrowDownToLine} title="No money added yet" body="Top-ups show here the moment the first one arrives." />
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-line">
            {data.recent.slice(0, 15).map((r) => {
              const at = Date.parse(r.deliveredAt ?? r.createdAt);
              return (
                <li key={r.id} className="flex items-center gap-3 py-3">
                  <Avatar address={r.wallet} preset={r.avatar ?? undefined} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm/[130%] text-heading truncate">{r.username ? `@${r.username}` : short(r.wallet)}</span>
                    <span className="block text-xs/[130%] text-nav-muted">{Number.isFinite(at) ? timeAgo(Math.floor(at / 1000)) : ""}</span>
                  </span>
                  <span className="text-sm/none text-heading tabular-nums shrink-0">{formatNaira(r.amountNaira)}</span>
                  {r.txHash && (
                    <a href={`https://celoscan.io/tx/${r.txHash}`} target="_blank" rel="noreferrer" className="text-xs/none text-brand hover:underline shrink-0">Receipt</a>
                  )}
                </li>
              );
            })}
          </ul>
        )
      )}
    </Card>
  );
}
