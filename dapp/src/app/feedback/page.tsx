"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import type { FeedbackKind } from "@/lib/seasonForms";
import {
  CARD, Done, Notice, PrizeRow, SeasonGate, SeasonPage, useSeasonStatus, type SeasonStatus,
} from "@/components/season/SeasonForm";
import { FeedbackForm } from "@/components/season/FeedbackForm";

interface Status extends SeasonStatus { sent?: { player: boolean; stuck: boolean } }

const FORMS: { id: FeedbackKind; label: string }[] = [
  { id: "player", label: "I play GoodDrops" },
  { id: "stuck", label: "I got stuck verifying" },
];

export default function FeedbackPage() {
  const { data: status, reload } = useSeasonStatus<Status>("/api/season/feedback");
  const [kind, setKind] = useState<FeedbackKind | null>(null);

  // Start on the form that fits: players who can't verify yet see the stuck form.
  useEffect(() => {
    if (kind || !status?.address) return;
    setKind(status.verified ? "player" : "stuck");
  }, [status, kind]);
  const current: FeedbackKind = kind ?? "player";

  return (
    <SeasonPage
      title="Feedback challenge"
      tag="100,000 G$"
      intro="Five minutes of honest answers helps us make GoodDrops better, and could win you G$. Tell us what you love, what gets in the way and what you'd add."
      aside={<Prizes />}
    >
      <SeasonGate
        status={status}
        opens="The feedback challenge opens at 10 am on Saturday 12 December."
        closed="The feedback challenge closed on 19 December. Winners are paid on Monday 21 December."
      >
        <div className="bg-white rounded-full p-1 flex w-full sm:w-fit" role="tablist" aria-label="Which form">
          {FORMS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={current === f.id}
              onClick={() => setKind(f.id)}
              className={clsx(
                "h-10 flex-1 sm:flex-none px-5 rounded-full text-sm/none cursor-pointer motion-safe:transition-colors whitespace-nowrap",
                current === f.id ? "bg-brand text-white" : "text-nav-muted hover:text-heading",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        {status && (status.sent?.[current]
          ? <Done
              title="Thanks, we've got your answers"
              body={current === "player"
                ? "Winners are picked after the challenge closes on 19 December and paid on Monday 21 December."
                : "Thank you for telling us. We'll use this to make verifying easier, and the 10 prizes for this form are drawn after 19 December."}
            >
              <Link href="/competition" className="mt-6 h-11 px-6 rounded-full border border-line text-sm/none text-heading flex items-center hover:bg-surface">
                See the competitions
              </Link>
            </Done>
          : current === "player" && !status.verified
            ? <Notice title="This form is for verified players"
                body="Prizes go to verified players. If verifying is where you got stuck, switch to the other form: it has its own 10 prizes." />
            : current === "player" && !status.username
              ? <NeedsUsername />
              : <FeedbackForm key={current} kind={current} address={status.address!} onSent={reload} />)}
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
          <PrizeRow label="5 most useful answers" amount="6,000 G$ each" />
          <PrizeRow label="25 lucky draw winners" note="From everyone who answers" amount="2,000 G$ each" />
          <PrizeRow label="10 from the stuck form" note="Drawn from people who couldn't verify" amount="2,000 G$ each" />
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

