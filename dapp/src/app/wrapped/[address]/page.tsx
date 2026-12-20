import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getUsername } from "@/lib/serverProfile";
import { shortAddr } from "@/lib/utils";
import { WRAPPED_YEAR } from "@/lib/wrapped/stats";
import { isSlideId } from "@/lib/wrapped/slides";
import { WrappedPublic } from "./WrappedPublic";

interface PageProps { params: Promise<{ address: string }>; searchParams: Promise<{ card?: string }> }

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

// A shared Wrapped. Metadata is server-rendered so X unfurls the link into the
// card drawn by ./opengraph-image.
export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { address } = await params;
  const { card } = await searchParams;
  if (!ADDR_RE.test(address)) return {};
  const username = await getUsername(address);
  const name = username ? `@${username}` : shortAddr(address);
  const canonical = `/wrapped/${address.toLowerCase()}`;
  const title = `${name}'s GoodDrops Wrapped ${WRAPPED_YEAR}`;
  const image = `/wrapped/${address.toLowerCase()}/card-image${isSlideId(card) ? `?card=${card}` : ""}`;
  const description = `How ${name} hunted, hid and spent G$ in ${WRAPPED_YEAR}. See yours on GoodDrops.`;
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical, type: "website", images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function WrappedAddressPage({ params }: PageProps) {
  const { address } = await params;
  if (!ADDR_RE.test(address)) notFound();
  return <WrappedPublic address={address.toLowerCase()} />;
}
