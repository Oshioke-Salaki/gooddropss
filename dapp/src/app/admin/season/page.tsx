"use client";
import { useEffect, useState } from "react";
import { ClipboardList, Copy, Check, ExternalLink } from "lucide-react";
import { AdminPage, Button, Card, ChoiceChip, EmptyState, RowsSkeleton, Stat, timeAgo } from "@/components/admin/ui";
import {
  PLAYER_QUESTIONS, STUCK_QUESTIONS, CONTENT_CATEGORIES,
  type ContentEntry, type FeedbackEntry, type Question,
} from "@/lib/seasonForms";

type Tab = "player" | "stuck" | "content";
interface Data { player: FeedbackEntry[]; stuck: FeedbackEntry[]; content: ContentEntry[] }

const TABS: { id: Tab; label: string }[] = [
  { id: "player", label: "Player feedback" },
  { id: "stuck", label: "Stuck verifying" },
  { id: "content", label: "Content entries" },
];

const catLabel = (id: string) => CONTENT_CATEGORIES.find((c) => c.id === id)?.label ?? id;

/** One CSV cell, quoted, with formula characters neutralised for spreadsheets. */
function cell(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function toCsv(tab: Tab, d: Data): string {
  if (tab === "content") {
    const head = ["time", "username", "wallet", "category", "x_handle", "link"];
    const rows = d.content.map((e) => [new Date(e.ts * 1000).toISOString(), e.username, e.wallet, catLabel(e.category), e.handle, e.url]);
    return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
  }
  const qs = tab === "player" ? PLAYER_QUESTIONS : STUCK_QUESTIONS;
  const head = ["time", "username", "wallet", "verified", ...qs.map((q) => q.id)];
  const rows = d[tab].map((e) => [new Date(e.ts * 1000).toISOString(), e.username, e.wallet, e.verified ? "yes" : "no", ...qs.map((q) => answerText(q, e.answers[q.id]))]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}

function answerText(q: Question, v: string | undefined): string {
  if (!v) return "";
  return q.choices?.find((c) => c.id === v)?.label ?? v;
}

export default function AdminSeasonPage() {
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("player");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch("/api/admin/season", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Data>) : null))
      .then(setData)
      .catch(() => setData(null));
  }, []);

  function copy() {
    if (!data) return;
    navigator.clipboard?.writeText(toCsv(tab, data)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => {});
  }

  const count = data ? (tab === "content" ? data.content.length : data[tab].length) : 0;

  return (
    <AdminPage
      title="Season forms"
      subtitle="Feedback challenge answers and content competition entries. Copy a tab as CSV to paste into a spreadsheet for judging and the draw."
      actions={data && count > 0 ? (
        <Button onClick={copy}>{copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}{copied ? "Copied" : "Copy CSV"}</Button>
      ) : undefined}
      width="max-w-[1040px]"
    >
      <div className="grid grid-cols-3 gap-3 mb-6">
        <Stat label="Player feedback" value={data?.player.length ?? 0} loading={data === undefined} />
        <Stat label="Stuck verifying" value={data?.stuck.length ?? 0} loading={data === undefined} />
        <Stat label="Content entries" value={data?.content.length ?? 0} loading={data === undefined} />
      </div>

      <div className="flex flex-wrap gap-2 mb-6">
        {TABS.map((t) => <ChoiceChip key={t.id} on={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</ChoiceChip>)}
      </div>

      {data === undefined ? <RowsSkeleton count={4} height="h-40" />
        : data === null ? <Card><EmptyState icon={ClipboardList} title="Couldn't load entries" body="Refresh to try again." /></Card>
        : count === 0 ? <Card><EmptyState icon={ClipboardList} title="Nothing yet" body="Answers show up here as players send them." /></Card>
        : tab === "content" ? <ContentList entries={data.content} />
        : <FeedbackList entries={data[tab]} questions={tab === "player" ? PLAYER_QUESTIONS : STUCK_QUESTIONS} />}
    </AdminPage>
  );
}

function Who({ username, wallet, ts }: { username: string | null; wallet: string; ts: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 flex-wrap">
      <p className="text-base/none text-heading">{username ?? "No username"}</p>
      <p className="text-xs/none text-nav-muted">{wallet.slice(0, 6)}…{wallet.slice(-4)} · {timeAgo(ts)}</p>
    </div>
  );
}

function FeedbackList({ entries, questions }: { entries: FeedbackEntry[]; questions: Question[] }) {
  return (
    <div className="flex flex-col gap-3">
      {entries.map((e) => (
        <Card key={e.wallet + e.ts}>
          <Who username={e.username} wallet={e.wallet} ts={e.ts} />
          <dl className="mt-4 flex flex-col gap-3">
            {questions.map((q) => {
              const a = answerText(q, e.answers[q.id]);
              if (!a) return null;
              return (
                <div key={q.id}>
                  <dt className="text-xs/[140%] text-nav-muted">{q.label}</dt>
                  <dd className="mt-1 text-sm/[150%] text-heading whitespace-pre-wrap break-words">{a}</dd>
                </div>
              );
            })}
          </dl>
        </Card>
      ))}
    </div>
  );
}

function ContentList({ entries }: { entries: ContentEntry[] }) {
  return (
    <Card className="p-0 lg:p-0">
      <ul>
        {entries.map((e) => (
          <li key={e.id} className="px-5 lg:px-6 py-4 border-b border-line last:border-b-0 flex flex-col gap-2">
            <Who username={e.username} wallet={e.wallet} ts={e.ts} />
            <div className="flex items-center gap-3 min-w-0">
              <span className="h-7 px-3 rounded-full bg-surface text-xs/none text-heading flex items-center shrink-0">{catLabel(e.category)}</span>
              <a href={`https://x.com/${e.handle}`} target="_blank" rel="noopener noreferrer" className="text-sm/none text-nav-muted hover:text-brand shrink-0">@{e.handle}</a>
              <a href={e.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex items-center gap-1.5 text-sm/none text-heading hover:text-brand">
                <span className="truncate">{e.url.replace(/^https:\/\//, "")}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
