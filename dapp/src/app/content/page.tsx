"use client";
import Link from "next/link";
import { AtSign, ExternalLink, Trophy, UserCheck } from "lucide-react";
import { CONTENT_FOLLOWS, CONTENT_TAGS, type ContentCategory, type ContentEntry } from "@/lib/seasonForms";
import {
  CARD, PrizeRow, SeasonGate, SeasonPage, useSeasonStatus, type SeasonStatus,
} from "@/components/season/SeasonForm";
import { EntryForm } from "@/components/season/ContentEntryForm";

interface Status extends SeasonStatus { entries?: ContentEntry[] }

const CAT_LABEL: Record<ContentCategory, string> = { video: "Video", thread: "Thread or flyer", cashout: "Cash-out story" };

export default function ContentPage() {
  const { data: status, setData, reload } = useSeasonStatus<Status>("/api/season/content");
  const entries = status?.entries ?? [];

  return (
    <SeasonPage
      title="Content competition"
      tag="with GoodCash"
      intro="Make a video, a thread or a flyer about GoodDrops, post it on X, then paste the link here. The best posts share 300,000 G$, and every valid entry also goes into a lucky draw. This is one competition, not a weekly one: entries are open until Wednesday 30 December."
      aside={<Prizes />}
    >
      <Steps />
      <Rules />
      <SeasonGate
        status={status}
        needVerified
        onRetry={reload}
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
                  onCheck={async () => (await reload())?.entries ?? null}
                  onWindowChanged={reload}
                />}
            {entries.length > 0 && <MyEntries entries={entries} />}
          </>
        )}
      </SeasonGate>
      {/* After entries close, people still see what they entered. */}
      {status?.window === "closed" && entries.length > 0 && <MyEntries entries={entries} />}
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
          <PrizeRow label="Thread or flyer" amount="40k · 25k · 15k" />
          <PrizeRow label="Cash-out story" note="Judged with GoodCash" amount="25k · 15k · 10k" />
          <PrizeRow label="Lucky draw" note="15 winners from every valid entry" amount="3,000 G$ each" />
        </div>
      </div>
      <div className={CARD}>
        <p className="text-xl/none text-heading">Good to know</p>
        <ul className="mt-4 flex flex-col gap-3 text-sm/[150%] text-nav-muted">
          <li>Up to 3 entries in each category. Each post can be entered once.</li>
          <li>For cash-out stories, hide account numbers and balances.</li>
          <li>Original posts only. Bought views or someone else&rsquo;s video means no prize. One prize per person per category.</li>
        </ul>
      </div>
    </>
  );
}

/** The whole thing in three steps, first on the page. */
function Steps() {
  const steps = [
    { t: "Make it", d: "A video, a thread or a flyer about GoodDrops. Or a cash-out story: G$ from the app to naira in your bank." },
    { t: "Post it on X", d: "Only X counts. Tag the four accounts below in your post and follow the two." },
    { t: "Paste the link here", d: "Copy your post's link from X (Share, then Copy link) and enter it below before Wednesday 30 December, 11:59 pm." },
  ];
  return (
    <div className={CARD}>
      <p className="text-xl/none text-heading">How it works</p>
      <ol className="mt-5 grid gap-3 sm:grid-cols-3">
        {steps.map((x, i) => (
          <li key={x.t} className="min-w-0 rounded-3xl bg-surface p-4">
            <span className="w-8 h-8 rounded-full bg-brand text-white text-sm/none flex items-center justify-center">{i + 1}</span>
            <p className="mt-3 text-base/[130%] text-heading">{x.t}</p>
            <p className="mt-1.5 text-sm/[150%] text-nav-muted">{x.d}</p>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-sm/[150%] text-nav-muted">Winners are announced on Saturday 2 January and paid on Monday 4 January.</p>
    </div>
  );
}

/** The must-dos and what quality means, above the form so nobody misses them. */
function Rules() {
  return (
    <div className={CARD}>
      <p className="text-xl/none text-heading">Only entries that do all three are considered</p>
      <div className="mt-5 flex flex-col gap-3">
        <Must icon={<XMark />} title="Post on X">
          <p className="text-sm/[150%] text-nav-muted">TikTok, Instagram and other apps aren&rsquo;t counted.</p>
        </Must>
        <Must icon={<AtSign className="w-5 h-5" strokeWidth={2} />} title="Tag all four in your post">
          <HandleChips list={CONTENT_TAGS} />
        </Must>
        <Must icon={<UserCheck className="w-5 h-5" strokeWidth={2} />} title="Follow both on X">
          <HandleChips list={CONTENT_FOLLOWS} />
        </Must>
      </div>

      <div className="mt-6 pt-6 border-t border-line">
        <p className="flex items-center gap-2 text-base/none text-heading">
          <Trophy className="w-5 h-5 text-brand" strokeWidth={2} /> How we pick the winners
        </p>
        <p className="mt-3 text-sm/[150%] text-nav-muted">The GoodDrops team judges every entry by hand. Quality wins, not volume.</p>
        <ul className="mt-4 flex flex-col gap-3 text-sm/[150%] text-nav-muted">
          <li><span className="text-heading">It shows the real app.</span> Hiding a drop, finding one, opening a chest, a real place near you.</li>
          <li><span className="text-heading">A newcomer gets it.</span> Someone who has never heard of GoodDrops should understand it and want to try.</li>
          <li><span className="text-heading">It&rsquo;s yours and it&rsquo;s well made.</span> Your idea, your footage, your words, your design. Clear sound, readable text.</li>
          <li><span className="text-heading">Cash-out stories:</span> a real withdrawal from G$ to your bank, with account numbers and balances hidden.</li>
          <li>Views and likes help but don&rsquo;t decide it. Copied work, AI spam and bought views get nothing.</li>
        </ul>
      </div>
    </div>
  );
}

/** The X logo, drawn small to sit in a Must badge. */
function XMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor" aria-hidden="true">
      <path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.65l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23 5.45-6.23Zm-1.16 17.52h1.83L7.08 4.13H5.12l11.96 15.64Z" />
    </svg>
  );
}

function Must({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-3xl bg-surface p-4 sm:pl-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-center gap-3 text-base/none text-heading shrink-0">
        <span className="w-9 h-9 rounded-full bg-white text-brand flex items-center justify-center shrink-0">{icon}</span>
        {title}
      </p>
      <div className="flex flex-wrap gap-2 sm:justify-end">{children}</div>
    </div>
  );
}

function HandleChips({ list }: { list: readonly string[] }) {
  return (
    <>
      {list.map((h) => (
        <a key={h} href={`https://x.com/${h}`} target="_blank" rel="noopener noreferrer"
          className="h-9 px-3.5 rounded-full bg-white border border-line text-sm/none text-heading flex items-center hover:border-brand hover:text-brand motion-safe:transition-colors">
          @{h}
        </a>
      ))}
    </>
  );
}
