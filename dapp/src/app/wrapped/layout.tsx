import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Wrapped 2026",
  description: "Your GoodDrops year: every drop you found, every step you took and the hunter you turned out to be.",
};

export default function WrappedLayout({ children }: { children: React.ReactNode }) {
  return children;
}
