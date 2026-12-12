import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Content competition with GoodCash",
  description: "Post a video, a thread or your cash-out story about GoodDrops and win from 300,000 G$. Entries close 30 December.",
  alternates: { canonical: "/content" },
  openGraph: {
    title: "GoodDrops content competition with GoodCash: 300,000 G$",
    description: "Post about GoodDrops on X, TikTok or Instagram and enter here.",
    url: "/content",
  },
};

export default function ContentLayout({ children }: { children: React.ReactNode }) {
  return children;
}
