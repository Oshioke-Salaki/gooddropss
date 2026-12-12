"use client";
import Link from "next/link";
import {
  CARD, Done, PrizeRow, SeasonGate, SeasonPage, useSeasonStatus, type SeasonStatus,
} from "@/components/season/SeasonForm";
import { FeedbackForm } from "@/components/season/FeedbackForm";

interface Status extends SeasonStatus { sent?: { player: boolean } }

export default function FeedbackPage() {
  const { data: status, reload } = useSeasonStatus<Status>("/api/season/feedback");

  return (
    <SeasonPage
      title="Feedback challenge"
      tag="100,000 G$"
      intro="Five minutes of honest answers helps us make GoodDrops better, and could win you G$. Tell us what you love, what gets in the way and what you'd add."
      aside={<Prizes />}
    >
      <SeasonGate
        status={status}
        needVerified
        opens="The feedback challenge opens at 10 am on Saturday 12 December."
        closed="The feedback challenge closed on 19 December. Winners are paid on Monday 21 December."
      >
        {status && (status.sent?.player
          ? <Done
              title="Thanks, we've got your answers"
              body="Winners are picked after the challenge closes on 19 December and paid on Monday 21 December."
            >
              <Link href="/competition" className="mt-6 h-11 px-6 rounded-full border border-line text-sm/none text-heading flex items-center hover:bg-surface">
                See the competitions
              </Link>
            </Done>
          : !status.username
            ? <NeedsUsername />
            : <FeedbackForm kind="player" address={status.address!} onSent={reload} />)}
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
          <li>Open until Saturday 19 December, 11:59 pm.</li>
          <li>One entry per person. Honest answers count more than long ones.</li>
          <li>The draw is done on a shared screen and posted in the group.</li>
          <li>Winners are paid on Monday 21 December, straight to their GoodDrops wallet.</li>
        </ul>
      </div>
    </>
  );
}

