"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ChevronRight, Copy, Check, Search, Users, X, Receipt } from "lucide-react";
import { formatNaira } from "@/lib/goodcash";
import { Avatar } from "@/components/Avatar";
import { Sheet } from "@/components/ui/Sheet";
import { Card, ChoiceChip, EmptyState, Hint, RowsSkeleton, SectionTitle, Select, Tag, timeAgo, inputCls } from "./ui";

// Every withdrawal to a bank, searchable by player, with each player's own
// history and totals. Grouped by GoodDollar identity, so one person with two
// wallets is one player. The payout log holds the last 5,000 withdrawals, so
// everything here is worked out in the browser and filters instantly.

interface Row { id: string; wallet: string; root?: string; username?: string | null; avatar?: string | null; amountG: string; naira: number; nairaPerDollar: number; txHash: string | null; paidAt: string }
interface Player { key: string; username: string | null; avatar: string | null; wallets: string[]; rows: Row[]; g: number; naira: number; first: number; last: number }

type View = "people" | "all";
type Period = "all" | "30" | "7" | "1";
type Sort = "amount" | "recent" | "count";

const PERIODS: { id: Period; label: string }[] = [
  { id: "all", label: "All time" }, { id: "30", label: "30 days" }, { id: "7", label: "7 days" }, { id: "1", label: "Today" },
];
const PAGE = 25;

const g = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ms = (r: Row) => new Date(r.paidAt).getTime();
const when = (t: number) => new Date(t).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = (t: number) => new Date(t).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
const keyOf = (r: Row) => (r.root || r.wallet).toLowerCase();
const nameOf = (p: Pick<Player, "username" | "wallets">) => (p.username ? `@${p.username}` : short(p.wallets[0]));

function since(period: Period): number {
  if (period === "all") return 0;
  if (period === "1") { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
  return Date.now() - Number(period) * 86_400_000;
}

function groupPlayers(rows: Row[]): Player[] {
  const map = new Map<string, Player>();
  for (const r of rows) {
    const k = keyOf(r), t = ms(r);
    let p = map.get(k);
    if (!p) { p = { key: k, username: null, avatar: null, wallets: [], rows: [], g: 0, naira: 0, first: t, last: t }; map.set(k, p); }
    p.rows.push(r);
    p.g += Number(r.amountG) || 0;
    p.naira += r.naira || 0;
    p.first = Math.min(p.first, t); p.last = Math.max(p.last, t);
    if (!p.username && r.username) p.username = r.username;
    if (!p.avatar && r.avatar) p.avatar = r.avatar;
    const w = r.wallet.toLowerCase();
    if (!p.wallets.includes(w)) p.wallets.push(w);
  }
  for (const p of map.values()) p.rows.sort((a, b) => ms(b) - ms(a));
  return [...map.values()];
}

const matches = (q: string, username: string | null | undefined, ...addrs: (string | undefined)[]) =>
  !q || (username ?? "").toLowerCase().includes(q.replace(/^@/, "")) || addrs.some((a) => a && a.toLowerCase().includes(q));

export function WithdrawalHistory() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<View>("people");
  const [period, setPeriod] = useState<Period>("all");
  const [sort, setSort] = useState<Sort>("amount");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/cashouts?all=1")
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d) => setRows(d.recent ?? []))
      .catch(() => setErr("Couldn't load the withdrawal history. Refresh to try again."));
  }, []);
  useEffect(() => { setShown(PAGE); }, [view, period, sort, q]);

  // Players over ALL time (for the detail sheet and ranks), and over the chosen period (for the list).
  const everyone = useMemo(() => groupPlayers(rows ?? []), [rows]);
  const rankOf = useMemo(() => new Map([...everyone].sort((a, b) => b.g - a.g).map((p, i) => [p.key, i + 1])), [everyone]);
  const inPeriod = useMemo(() => { const t = since(period); return (rows ?? []).filter((r) => ms(r) >= t); }, [rows, period]);
  const needle = q.trim().toLowerCase();

  const people = useMemo(() => {
    const list = groupPlayers(inPeriod).filter((p) => matches(needle, p.username, p.key, ...p.wallets));
    const by: Record<Sort, (a: Player, b: Player) => number> = {
      amount: (a, b) => b.g - a.g, recent: (a, b) => b.last - a.last, count: (a, b) => b.rows.length - a.rows.length || b.g - a.g,
    };
    return list.sort(by[sort]);
  }, [inPeriod, needle, sort]);
  const list = useMemo(
    () => inPeriod.filter((r) => matches(needle, r.username, r.wallet, r.root, r.txHash ?? undefined)).sort((a, b) => ms(b) - ms(a)),
    [inPeriod, needle],
  );

  const shownRows = view === "people" ? people : list;
  const sum = (view === "people" ? people.flatMap((p) => p.rows) : list);
  const totalG = sum.reduce((t, r) => t + (Number(r.amountG) || 0), 0);
  const totalN = sum.reduce((t, r) => t + (r.naira || 0), 0);
  const nPeople = view === "people" ? people.length : new Set(list.map(keyOf)).size;
  const open = openKey ? everyone.find((p) => p.key === openKey) ?? null : null;

  return (
    <Card className="mb-6">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <SectionTitle>Withdrawal history</SectionTitle>
        <div className="flex gap-2" role="tablist" aria-label="View">
          <ChoiceChip on={view === "people"} onClick={() => setView("people")} role="tab" aria-selected={view === "people"}><Users className="w-4 h-4" />People</ChoiceChip>
          <ChoiceChip on={view === "all"} onClick={() => setView("all")} role="tab" aria-selected={view === "all"}><Receipt className="w-4 h-4" />All withdrawals</ChoiceChip>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-3 mb-3">
        <label className="relative flex-1 min-w-0">
          <span className="sr-only">Search</span>
          <Search className="w-4 h-4 text-nav-muted absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input id="wd-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === "people" ? "Search by username or wallet" : "Search by username, wallet or transaction"}
            className={`${inputCls} pl-11 pr-11 text-base/none lg:text-sm/none`} autoComplete="off" spellCheck={false} />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-nav-muted hover:bg-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          )}
        </label>
        {view === "people" && (
          <Select id="wd-sort" aria-label="Sort people" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="lg:w-56">
            <option value="amount">Most withdrawn</option>
            <option value="recent">Most recent</option>
            <option value="count">Most withdrawals</option>
          </Select>
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1 mb-4 -mx-1 px-1">
        {PERIODS.map((p) => <ChoiceChip key={p.id} on={period === p.id} onClick={() => setPeriod(p.id)}>{p.label}</ChoiceChip>)}
      </div>

      {err && <Hint text={err} tone="bad" className="mb-3" />}
      {!rows && !err ? <RowsSkeleton count={5} height="h-16" /> : rows && (
        <>
          <p className="text-sm/[145%] text-nav-muted mb-3 tabular-nums">
            {g(nPeople)} {nPeople === 1 ? "person" : "people"} · {g(sum.length)} {sum.length === 1 ? "withdrawal" : "withdrawals"} · <span className="text-heading">{g(totalG)} G$</span> · {formatNaira(totalN)}
          </p>
          {shownRows.length === 0 ? (
            <EmptyState icon={Search} title={needle ? "No one matches that search" : "No withdrawals in this period"} body={needle ? "Try part of a username or a wallet address." : "Pick a longer period to see more."} />
          ) : view === "people" ? (
            <ul className="divide-y divide-line -mx-2">
              {people.slice(0, shown).map((p) => (
                <li key={p.key}>
                  <button type="button" onClick={() => setOpenKey(p.key)}
                    className="w-full flex items-center gap-3 px-2 py-3 rounded-2xl text-left hover:bg-surface focus-visible:bg-surface outline-none cursor-pointer motion-safe:transition-colors">
                    <span className="hidden sm:block w-7 text-sm/none text-nav-muted tabular-nums text-right shrink-0">{period === "all" && sort === "amount" ? rankOf.get(p.key) : ""}</span>
                    <Avatar address={p.key} preset={p.avatar} size={40} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-base/tight text-heading truncate">{nameOf(p)}</span>
                      <span className="block text-sm/tight text-nav-muted truncate mt-1">
                        {p.rows.length} {p.rows.length === 1 ? "withdrawal" : "withdrawals"}<span className="hidden sm:inline"> · last {timeAgo(Math.floor(p.last / 1000))}</span>
                      </span>
                    </span>
                    <span className="text-right shrink-0">
                      <span className="block text-base/tight text-heading tabular-nums whitespace-nowrap">{g(p.g)} G$</span>
                      <span className="block text-sm/tight text-nav-muted tabular-nums whitespace-nowrap mt-1">{formatNaira(p.naira)}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-nav-muted shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-sm/[140%] min-w-[560px]">
                <thead>
                  <tr className="text-left text-nav-muted">
                    <th className="font-normal py-2 px-2">When</th>
                    <th className="font-normal py-2 px-2">Player</th>
                    <th className="font-normal py-2 px-2 text-right">G$</th>
                    <th className="font-normal py-2 px-2 text-right">Naira</th>
                    <th className="font-normal py-2 px-2 text-right">Rate ($1)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.slice(0, shown).map((r) => (
                    <tr key={r.id} onClick={() => setOpenKey(keyOf(r))} className="text-heading hover:bg-surface cursor-pointer motion-safe:transition-colors">
                      <td className="py-2.5 px-2 whitespace-nowrap">{when(ms(r))}</td>
                      <td className="py-2.5 px-2">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpenKey(keyOf(r)); }} className="flex items-center gap-2.5 text-left cursor-pointer outline-none focus-visible:underline">
                          <Avatar address={keyOf(r)} preset={r.avatar} size={28} />
                          <span className="min-w-0">
                            <span className="block truncate">{r.username ? `@${r.username}` : "No username"}</span>
                            <span className="block text-xs/[140%] text-nav-muted">{short(r.wallet)}</span>
                          </span>
                        </button>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">{g(Number(r.amountG))}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap">{formatNaira(r.naira)}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap text-nav-muted">{r.nairaPerDollar ? formatNaira(r.nairaPerDollar) : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {shownRows.length > shown && (
            <div className="flex justify-center mt-4">
              <button type="button" onClick={() => setShown((n) => n + PAGE)}
                className="h-11 px-5 rounded-full border border-line text-sm/none text-heading hover:bg-surface cursor-pointer">
                Show {Math.min(PAGE, shownRows.length - shown)} more of {g(shownRows.length - shown)}
              </button>
            </div>
          )}
        </>
      )}

      {open && <PlayerSheet p={open} rank={rankOf.get(open.key) ?? 0} of={everyone.length} allG={everyone.reduce((t, x) => t + x.g, 0)} onClose={() => setOpenKey(null)} />}
    </Card>
  );
}

function PlayerSheet({ p, rank, of, allG, onClose }: { p: Player; rank: number; of: number; allG: number; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(p.key); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };
  const avgG = p.g / p.rows.length;
  const share = allG > 0 ? (100 * p.g) / allG : 0;
  // Biggest single withdrawal, to scale each row's bar.
  const maxG = Math.max(...p.rows.map((r) => Number(r.amountG) || 0), 1);
  return (
    <Sheet title="Withdrawal history" onClose={onClose} width={560}>
      <div className="flex items-center gap-3 mt-2 mb-5">
        <Avatar address={p.key} preset={p.avatar} size={56} />
        <div className="min-w-0 flex-1">
          <p className="text-xl/tight text-heading truncate">{nameOf(p)}</p>
          <button type="button" onClick={copy} className="mt-1 inline-flex items-center gap-1.5 text-sm/none text-nav-muted hover:text-heading cursor-pointer">
            {short(p.key)} {copied ? <Check className="w-3.5 h-3.5 text-brand" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
        <a href={`/hunter/${p.key}`} target="_blank" rel="noopener noreferrer"
          className="shrink-0 inline-flex items-center gap-1 h-9 px-3.5 rounded-full border border-line text-sm/none text-heading hover:bg-surface">
          Profile <ArrowUpRight className="w-4 h-4" />
        </a>
      </div>

      <div className="rounded-3xl bg-brand text-white p-5 mb-3">
        <p className="text-sm/none text-white/80">Withdrawn in total</p>
        <p className="mt-2 tabular-nums whitespace-nowrap" style={{ fontSize: "clamp(26px, 7vw, 34px)", lineHeight: 1 }}>{g(p.g)} G$</p>
        <p className="mt-2 text-base/none text-white/90 tabular-nums">{formatNaira(p.naira)}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 mb-5 text-sm/none">
        {[
          ["Withdrawals", g(p.rows.length)],
          ["Average", `${g(avgG)} G$`],
          ["Rank", `${rank} of ${of}`],
          ["Share of all", `${share < 0.1 ? "<0.1" : share.toFixed(1)}%`],
          ["First", day(p.first)],
          ["Latest", `${day(p.last)}`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-line p-3.5 min-w-0">
            <dt className="text-nav-muted">{k}</dt>
            <dd className="mt-2 text-base/none text-heading tabular-nums truncate">{v}</dd>
          </div>
        ))}
      </dl>

      {p.wallets.length > 1 && (
        <div className="mb-5">
          <p className="text-sm/none text-nav-muted mb-2">Paid from {p.wallets.length} wallets</p>
          <div className="flex flex-wrap gap-2">{p.wallets.map((w) => <Tag key={w}>{short(w)}</Tag>)}</div>
        </div>
      )}

      <p className="text-sm/none text-nav-muted mb-2">Every withdrawal</p>
      <ul className="divide-y divide-line">
        {p.rows.map((r) => {
          const amt = Number(r.amountG) || 0;
          return (
            <li key={r.id} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base/tight text-heading tabular-nums whitespace-nowrap">{g(amt)} G$ <span className="text-nav-muted">· {formatNaira(r.naira)}</span></p>
                  <p className="text-sm/tight text-nav-muted mt-1">{when(ms(r))}{r.nairaPerDollar ? ` · ${formatNaira(r.nairaPerDollar)} per $1` : ""}</p>
                </div>
                {r.txHash ? (
                  <a href={`https://celoscan.io/tx/${r.txHash}`} target="_blank" rel="noopener noreferrer"
                    className="shrink-0 inline-flex items-center gap-1 text-sm/none text-brand hover:underline">Receipt <ArrowUpRight className="w-3.5 h-3.5" /></a>
                ) : <span className="shrink-0 text-sm/none text-nav-muted">No receipt</span>}
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-surface overflow-hidden" aria-hidden="true">
                <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, (100 * amt) / maxG)}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
