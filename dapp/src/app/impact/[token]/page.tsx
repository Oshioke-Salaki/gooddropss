import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/Nav";
import { ImpactReport } from "@/components/alwaysOn/ImpactReport";
import { getRedis } from "@/lib/redis";
import { SHARE_RE } from "@/lib/alwaysOn/actions";
import { reportFor, sharedCampaign } from "@/lib/alwaysOn/server";
import type { Kv } from "@/lib/alwaysOn/store";
import type { AonReport } from "@/lib/alwaysOn/report";

// A shared impact report. Only reachable through the link the sponsor made, gone
// the moment they stop sharing, and kept out of search results.

export const dynamic = "force-dynamic";

interface PageProps { params: Promise<{ token: string }> }

async function load(token: string): Promise<AonReport | null> {
  if (!SHARE_RE.test(token)) return null;
  const redis = getRedis();
  if (!redis) return null;
  const kv = redis as unknown as Kv;
  const c = await sharedCampaign(kv, token);
  return c ? reportFor(kv, c) : null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const r = await load(token).catch(() => null);
  if (!r) return { title: "Report not found", robots: { index: false, follow: false } };
  const title = `${r.campaign.name}: impact on GoodDrops`;
  const description = r.people
    ? `${r.people.toLocaleString("en")} verified people reached, ${Math.round(r.gFound).toLocaleString("en")} G$ found.`
    : "Daily G$ drops that bring verified people to real places.";
  return {
    title, description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function ImpactPage({ params }: PageProps) {
  const { token } = await params;
  const r = await load(token);
  if (!r) notFound();
  return (
    <div className="min-h-screen bg-surface font-sans">
      <Nav />
      <div className="pt-nav">
        <main className="mx-auto w-full max-w-[1100px] px-4 pb-20 pt-10 lg:px-8">
          <ImpactReport r={r} nowS={Math.floor(Date.now() / 1000)} />
          <div className="mt-10 flex flex-col items-start gap-4 rounded-3xl bg-white p-6 shadow-[0px_0px_12px_0px_#0000000A] sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-base/none text-heading">Bring people to your business</p>
              <p className="mt-2 text-sm/[140%] text-nav-muted">Set a budget once. New G$ drops go out around your area every day.</p>
            </div>
            <Link href="/sponsor?tab=always" className="flex h-12 shrink-0 items-center justify-center rounded-full bg-brand px-5 text-sm/none text-white hover:bg-brand/90">
              Start a campaign
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
