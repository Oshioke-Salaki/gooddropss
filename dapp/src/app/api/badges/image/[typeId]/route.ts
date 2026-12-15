import { readFile } from "node:fs/promises";
import path from "node:path";
import { getRedis } from "@/lib/redis";
import { tierOf } from "@/lib/badges";
import { defForTypeId } from "@/lib/badgeDefs";
import { badgeArtOrTier } from "@/components/profile/badgeArt";
import { TIER_LABEL } from "@/lib/badgeWall";

export const runtime = "nodejs";

/** Escape for SVG text and attribute values. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// One read per artwork per warm instance: the files never change between deploys.
const artCache = new Map<string, string>();
async function artDataUri(publicPath: string): Promise<string | null> {
  const hit = artCache.get(publicPath);
  if (hit) return hit;
  try {
    // publicPath only ever comes from badgeArtOrTier: a fixed list or a tier name.
    const buf = await readFile(path.join(process.cwd(), "public", publicPath.replace(/^\/+/, "")));
    const uri = `data:image/svg+xml;base64,${buf.toString("base64")}`;
    artCache.set(publicPath, uri);
    return uri;
  } catch {
    return null;
  }
}

// GET /api/badges/image/[typeId] — the 1:1 card a wallet shows for a saved
// badge: the badge's own medallion on brand blue, its name and its tier.
// Self-contained (the medallion is inlined), so it renders anywhere.
export async function GET(_req: Request, { params }: { params: Promise<{ typeId: string }> }) {
  const { typeId } = await params;
  const def = await defForTypeId(getRedis(), typeId);
  const tier = def ? tierOf(def) : "common";
  const art = await artDataUri(badgeArtOrTier(def?.id ?? "", tier));
  const name = esc((def?.name ?? "GoodDrops Badge").slice(0, 40));
  const size = name.length > 22 ? 34 : 44;
  const line = esc(`${TIER_LABEL[tier]} badge · GoodDrops`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
  <defs>
    <radialGradient id="glow" cx="50%" cy="40%" r="60%">
      <stop offset="0%" stop-color="#4B4BFF"/><stop offset="100%" stop-color="#2727E2"/>
    </radialGradient>
  </defs>
  <rect width="600" height="600" fill="url(#glow)"/>
  ${art ? `<image href="${art}" x="130" y="56" width="340" height="340" preserveAspectRatio="xMidYMid meet"/>` : `<circle cx="300" cy="226" r="150" fill="#ffffff" opacity="0.15"/>`}
  <text x="300" y="470" font-family="'DM Sans',Arial,Helvetica,sans-serif" font-size="${size}" font-weight="700" fill="#ffffff" text-anchor="middle">${name}</text>
  <text x="300" y="518" font-family="'DM Sans',Arial,Helvetica,sans-serif" font-size="22" fill="#ffffff" fill-opacity="0.75" text-anchor="middle">${line}</text>
</svg>`;

  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml",
      "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
