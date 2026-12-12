"use client";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import type { ContentCategory, ContentEntry } from "@/lib/seasonForms";
import {
  CARD, PrizeRow, SeasonGate, SeasonPage, useSeasonStatus, type SeasonStatus,
} from "@/components/season/SeasonForm";
import { EntryForm } from "@/components/season/ContentEntryForm";

interface Status extends SeasonStatus { entries?: ContentEntry[] }

const CAT_LABEL: Record<ContentCategory, string> = { video: "Video", thread: "Thread", cashout: "Cash-out story" };

export default function ContentPage() {
  const { data: status, setData } = useSeasonStatus<Status>("/api/season/content");
  const entries = status?.entries ?? [];

  return (
    <SeasonPage
      title="Content competition"
      tag="with GoodCash"
      intro="Post about GoodDrops on X, TikTok or Instagram, then enter your post here. 300,000 G$ in prizes across videos, threads and cash-out stories, plus a lucky draw for every valid entry."
      aside={<Prizes />}
    >
      <SeasonGate
        status={status}
        needVerified
        opens="Entries open at 10 am on Saturday 12 December."
        closed="Entries closed on 30 December. Winners are announced on Saturday 2 January and paid on Monday 4 January."
      >
        {status && (
          <>
            {!status.username
              ? <NeedsUsername />
              : <EntryForm
                  address={status.address!}
                  entries={entries}
                  onSaved={(next) => setData((s) => (s ? { ...s, entries: next } : s))}
                />}
            {entries.length > 0 && <MyEntries entries={entries} />}
          </>
        )}
      </SeasonGate>
    </SeasonPage>
  );
}

function NeedsUsername() {
  return (
    <div className={CARD}>
      <p className="text-xl/none text-heading">Pick a username first</p>
      <p className="mt-3 text-sm/[150%] text-nav-muted">So we can name you if you win. It takes a few seconds.</p>
      <Link href="/me" className="mt-6 h-14 w-full sm:w-80 rounded-full bg-brand text-white text-base/none flex items-center justify-center hover:bg-brand/90">
        Go to my profile
      </Link>
    </div>
  );
}

function MyEntries({ entries }: { entries: ContentEntry[] }) {
  return (
    <div className={CARD}>
      <p className="text-xl/none text-heading">Your entries</p>
      <ul className="mt-4">
        {[...entries].reverse().map((e) => (
          <li key={e.id} className="flex items-center gap-4 py-3 border-b border-line last:border-b-0">
            <span className="h-8 px-3 rounded-full bg-surface text-xs/none text-heading flex items-center shrink-0">{CAT_LABEL[e.category]}</span>
            <a href={e.url} target="_blank" rel="noopener noreferrer"
              className="min-w-0 flex-1 flex items-center gap-2 text-sm/none text-heading hover:text-brand">
              <span className="truncate">{e.url.replace(/^https:\/\//, "")}</span>
              <ExternalLink className="w-4 h-4 shrink-0" strokeWidth={2} />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Prizes() {
  return (
    <>
      <div className={CARD}>
        <p className="text-xl/none text-heading">Prizes</p>
        <div className="mt-4">
          <PrizeRow label="Video" amount="60k · 40k · 25k" />
          <PrizeRow label="Thread" amount="40k · 25k · 15k" />
          <PrizeRow label="Cash-out story" note="Judged with GoodCash" amount="25k · 15k · 10k" />
          <PrizeRow label="Lucky draw" note="15 winners from every valid entry" amount="3,000 G$ each" />
        </div>
      </div>
      <div className={CARD}>
        <p className="text-xl/none text-heading">How to enter</p>
        <ol className="mt-4 flex flex-col gap-3 text-sm/[150%] text-nav-muted list-decimal pl-5">
          <li>Post on X, TikTok or Instagram and tag GoodDrops and GoodCash.</li>
          <li>Follow both on X.</li>
          <li>Paste your post&rsquo;s link here before Wednesday 30 December, 11:59 pm.</li>
        </ol>
        <ul className="mt-5 pt-5 border-t border-line flex flex-col gap-3 text-sm/[150%] text-nav-muted">
          <li>Judged on real hunting, creativity and clarity. Views help but don&rsquo;t decide it.</li>
          <li>For cash-out stories, hide account numbers and balances.</li>
          <li>Original posts only. Bought views or someone else&rsquo;s video means no prize. One prize per person per category.</li>
          <li>Winners announced Saturday 2 January, paid Monday 4 January.</li>
        </ul>
      </div>
    </>
  );
}
