"use client";
import Link from "next/link";
import {
  CARD, Done, PrizeRow, SeasonGate, SeasonPage, useSeasonStatus, type SeasonStatus,
} from "@/components/season/SeasonForm";
import { FeedbackForm } from "@/components/season/FeedbackForm";

interface Status extends SeasonStatus { sent?: { player: boolean } }

export default function FeedbackPage() {
  const { data: status, setData, reload } = useSeasonStatus<Status>("/api/season/feedback");

  // Show the thanks straight away, then re-read in the background: on slow data
  // the player shouldn't wait on a second request to see that it worked.
  function sent() {
    setData((s) => (s ? { ...s, sent: { player: true } } : s));
    reload();
  }

  const thanks = (
    <Done
      title="Thanks, we've got your answers"
      body={status?.window === "closed"
        ? "The challenge has closed. Winners are paid on Monday 21 December, straight to their GoodDrops wallet."
        : "Winners are picked after the challenge closes at noon on Monday 21 December and paid the same day."}
    >
      <Link href="/competition" className="mt-6 h-11 px-6 rounded-full border border-line text-sm/none text-heading flex items-center hover:bg-surface">
        See the competitions
      </Link>
    </Done>
  );

  return (
    <SeasonPage
      title="Feedback challenge"
      tag="100,000 G$"
      intro="Five minutes of honest answers helps us make GoodDrops better, and could win you G$. Tell us what you love, what gets in the way and what you'd add."
      aside={<Prizes />}
    >
      {/* Someone who answered still sees their thanks after the challenge closes. */}
      {status?.window === "closed" && status.sent?.player ? thanks : (
        <SeasonGate
          status={status}
          needVerified
          onRetry={reload}
          opens="The feedback challenge opens at 10 am on Saturday 12 December."
          closed="The feedback challenge closed at noon on Monday 21 December. Winners are paid the same day."
        >
          {status && (status.sent?.player
            ? thanks
            : !status.username
              ? <NeedsUsername />
              : <FeedbackForm kind="player" address={status.address!} onSent={sent} onWindowChanged={reload} />)}
        </SeasonGate>
      )}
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

function Prizes() {
  return (
    <>
      <div className={CARD}>
        <p className="text-xl/none text-heading">Prizes</p>
        <div className="mt-4">
          <PrizeRow label="5 most useful answers" amount="8,000 G$ each" />
          <PrizeRow label="30 lucky draw winners" note="From everyone who answers" amount="2,000 G$ each" />
        </div>
      </div>
      <div className={CARD}>
        <p className="text-xl/none text-heading">How it works</p>
        <ul className="mt-4 flex flex-col gap-3 text-sm/[150%] text-nav-muted">
          <li>Open until Monday 21 December, 12 noon.</li>
          <li>One entry per person. Honest answers count more than long ones.</li>
          <li>The draw is done on a shared screen and posted in the group.</li>
          <li>Winners are paid on Monday 21 December, straight to their GoodDrops wallet.</li>
        </ul>
      </div>
    </>
  );
}

