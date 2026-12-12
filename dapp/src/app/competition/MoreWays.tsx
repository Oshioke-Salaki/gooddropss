"use client";
import Link from "next/link";
import { ChevronRight, MessageSquareText, Clapperboard } from "lucide-react";
import { CONTENT_CLOSES, FEEDBACK_CLOSES, formWindow } from "@/lib/seasonForms";

const WAYS = [
  { href: "/content", title: "Content competition", body: "Post about GoodDrops and win from 300,000 G$", Icon: Clapperboard, closes: CONTENT_CLOSES },
  { href: "/feedback", title: "Feedback challenge", body: "Five minutes of answers, 100,000 G$ in prizes", Icon: MessageSquareText, closes: FEEDBACK_CLOSES },
];

/** The season's other prizes, linked from the competition page while they're open. */
export function MoreWays({ now }: { now: number }) {
  const open = WAYS.filter((w) => formWindow(w.closes, now) !== "closed");
  if (!open.length) return null;
  return (
    <section aria-label="More ways to win" className="mt-6">
      <h2 className="text-xl/none text-heading mb-4">More ways to win</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {open.map(({ href, title, body, Icon }) => (
          <Link key={href} href={href}
            className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-5 flex items-center gap-4
              motion-safe:transition-colors hover:bg-white/80 group">
            <span className="w-11 h-11 rounded-full bg-brand-soft text-brand flex items-center justify-center shrink-0">
              <Icon className="w-5 h-5" strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base/none text-heading">{title}</span>
              <span className="block mt-2 text-sm/[140%] text-nav-muted">{body}</span>
            </span>
            <ChevronRight className="w-5 h-5 text-nav-muted shrink-0 motion-safe:transition-transform group-hover:translate-x-0.5" strokeWidth={2} />
          </Link>
        ))}
      </div>
    </section>
  );
}
