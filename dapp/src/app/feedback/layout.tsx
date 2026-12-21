import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Feedback challenge",
  description: "Tell us what you love, what's confusing and what you'd add to GoodDrops. 100,000 G$ in prizes for players' feedback, until 6 pm on 21 December.",
  alternates: { canonical: "/feedback" },
  openGraph: {
    title: "GoodDrops feedback challenge: 100,000 G$",
    description: "Five minutes of honest feedback could win you G$.",
    url: "/feedback",
  },
};

export default function FeedbackLayout({ children }: { children: React.ReactNode }) {
  return children;
}
