import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Content competition with GoodCash",
  description: "Make a video, a thread or a flyer about GoodDrops, post it on X and enter the link here. Win from 300,000 G$. Entries close 30 December.",
  alternates: { canonical: "/content" },
  openGraph: {
    title: "GoodDrops content competition with GoodCash: 300,000 G$",
    description: "Post about GoodDrops on X and enter here.",
    url: "/content",
  },
};

export default function ContentLayout({ children }: { children: React.ReactNode }) {
  return children;
}
