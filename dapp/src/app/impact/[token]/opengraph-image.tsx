import { ImageResponse } from "next/og";
import { MARK_G_TOP, MARK_G_BOTTOM, MARK_DROP, BRAND_SPARK } from "@/lib/brandMark";
import { getRedis } from "@/lib/redis";
import { SHARE_RE } from "@/lib/alwaysOn/actions";
import { reportFor, sharedCampaign } from "@/lib/alwaysOn/server";
import type { Kv } from "@/lib/alwaysOn/store";

export const runtime = "nodejs";
export const contentType = "image/png";
export const size = { width: 1200, height: 630 };
export const alt = "GoodDrops impact report";
// Crawlers re-fetch previews often; the numbers only move every few minutes.
export const revalidate = 600;

// Brand tokens (mirrors globals.css).
const BG = "#F5F5F5", CARD = "#FFFFFF", HEADING = "#121607", MUTED = "#6B6E63", BRAND = "#2727E2";

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512">
      <path d={MARK_G_TOP} fill={BRAND} />
      <path d={MARK_G_BOTTOM} fill={BRAND} />
      <path d={MARK_DROP} fill={BRAND_SPARK} />
    </svg>
  );
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const redis = getRedis();
  const c = redis && SHARE_RE.test(token) ? await sharedCampaign(redis as unknown as Kv, token).catch(() => null) : null;
  const r = c && redis ? await reportFor(redis as unknown as Kv, c).catch(() => null) : null;
  const stats = r
    ? [["People reached", r.people.toLocaleString("en")], ["G$ found", Math.round(r.gFound).toLocaleString("en")], ["Drops found", r.dropsFound.toLocaleString("en")]]
    : [];
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, background: BG, display: "flex", padding: 48, fontFamily: "system-ui, sans-serif" }}>
        <div style={{ flex: 1, background: CARD, borderRadius: 40, padding: 64, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <Mark size={64} />
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: 26, color: MUTED }}>Impact report</div>
              <div style={{ fontSize: 52, color: HEADING, maxWidth: 900, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{c?.name ?? "GoodDrops"}</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 56 }}>
            {stats.map(([label, value]) => (
              <div key={label} style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ fontSize: 84, color: label === "People reached" ? BRAND : HEADING, lineHeight: 1 }}>{value}</div>
                <div style={{ fontSize: 26, color: MUTED, marginTop: 14 }}>{label}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 24, color: MUTED }}>Verified people, found through daily G$ drops on GoodDrops</div>
        </div>
      </div>
    ),
    size,
  );
}
