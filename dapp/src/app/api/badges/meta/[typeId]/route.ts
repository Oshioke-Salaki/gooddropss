import { NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";
import { tierOf, categoryOf } from "@/lib/badges";
import { defForTypeId } from "@/lib/badgeDefs";
import { CATEGORY_LABEL, TIER_LABEL } from "@/lib/badgeWall";
import { SITE_URL } from "@/lib/site";

export const runtime = "nodejs";

// GET /api/badges/meta/[typeId] — ERC-721 metadata JSON for a badge type.
export async function GET(_req: Request, { params }: { params: Promise<{ typeId: string }> }) {
  const { typeId } = await params;
  const def = await defForTypeId(getRedis(), typeId);
  const tier = def ? tierOf(def) : null;
  const category = def ? categoryOf(def) : null;

  const attributes: { trait_type: string; value: string | number }[] = [
    { trait_type: "Badge", value: def?.name ?? "Unknown" },
    { trait_type: "Soulbound", value: "Yes" },
    { trait_type: "Type", value: def?.builtin ? "Core" : "Event" },
  ];
  if (tier) attributes.push({ trait_type: "Tier", value: TIER_LABEL[tier] });
  if (category) attributes.push({ trait_type: "Category", value: CATEGORY_LABEL[category] });
  if (def?.cap) attributes.push({ trait_type: "Copies", value: def.cap });

  const base = {
    name: def ? `GoodDrops · ${def.name}` : "GoodDrops Badge",
    description: def?.description ?? "A GoodDrops presence badge — proof a real human earned it in the real world.",
    image: `${SITE_URL}/api/badges/image/${encodeURIComponent(typeId)}`,
    external_url: `${SITE_URL}`,
    attributes,
  };
  // Cache: an hour in the browser, a day at the edge. A tier change made in
  // admin shows up within that window.
  return NextResponse.json(base, { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
}
