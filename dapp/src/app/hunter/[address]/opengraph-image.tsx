import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { headers } from "next/headers";
import { MARK_G_TOP, MARK_G_BOTTOM, MARK_DROP, BRAND_SPARK } from "@/lib/brandMark";
import { getUserAvatar, getUsername } from "@/lib/serverProfile";
import { fetchHunterProfile } from "@/lib/subgraph";
import { kitColor, kitLayers, parseKitId } from "@/lib/avatarKit";
import { avatarColor, avatarSrc, resolveAvatar } from "@/lib/avatars";
import { cardStats, headline, hello, hunterNumbers } from "@/lib/hunterCard";
import { avatarPng } from "@/lib/avatarPng";

export const contentType = "image/png";
export const size = { width: 1200, height: 630 };
export const alt = "A GoodDrops hunter's card";
export const runtime = "nodejs";   // sharp flattens the avatar (see lib/avatarPng)

const BRAND = "#2727E2";
const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

// The app's font, so the card reads as GoodDrops (static cuts of DM Sans; the
// renderer can't read the variable WOFF2 the site uses).
const fonts = Promise.all(["Regular", "Bold"].map((w) => readFile(join(process.cwd(), `assets/fonts/DMSans-${w}.ttf`))))
  .then(([regular, bold]) => [
    { name: "DM Sans", data: regular, weight: 400 as const, style: "normal" as const },
    { name: "DM Sans", data: bold, weight: 700 as const, style: "normal" as const },
  ])
  .catch(() => undefined);

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512">
      <path d={MARK_G_TOP} fill="#FFFFFF" />
      <path d={MARK_G_BOTTOM} fill="#FFFFFF" />
      <path d={MARK_DROP} fill={BRAND_SPARK} />
    </svg>
  );
}

/**
 * A hunter's card: what X shows for a hunter link, and the image the app
 * shares from a phone. Their avatar, "Hey, I'm …", a line that levels up with
 * what they've done, and their best numbers (lib/hunterCard).
 */
export default async function HunterCard({ params }: { params: Promise<{ address: string }> }) {
  const { address: raw } = await params;
  const address = ADDR_RE.test(raw) ? raw.toLowerCase() : "";
  const [username, preset, profile] = address
    ? await Promise.all([getUsername(address), getUserAvatar(address), fetchHunterProfile(address)])
    : [null, null, null];
  const numbers = hunterNumbers(profile ?? { dropsClaimed: [], dropsCreated: [] });
  const stats = cardStats(numbers);

  // The avatar, flattened to one PNG (the card renderer can't read WebP).
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const kit = parseKitId(preset);
  const explorer = kit ? null : resolveAvatar(preset, address || "0x0");
  const layers = kit ? kitLayers(kit, 1024) : [avatarSrc(explorer!.character, explorer!.tone)];
  const fill = kit ? kitColor(kit) : avatarColor(explorer!.background);
  const A = 486;
  const png = await avatarPng(layers, fill, A, origin).catch(() => null);

  const hi = hello(username);
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, background: BRAND, display: "flex", alignItems: "center", padding: "0 64px", gap: 60, color: "#FFFFFF", fontFamily: "DM Sans" }}>
        <div style={{ width: A, height: A, borderRadius: 40, background: fill, display: "flex", overflow: "hidden", flexShrink: 0 }}>
          {png && <img src={`data:image/png;base64,${png.toString("base64")}`} width={A} height={A} alt="" />}
        </div>

        <div style={{ flex: 1, height: A, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <Mark size={46} />
            <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: -0.5 }}>GoodDrops</span>
          </div>

          <div style={{ marginTop: 40, fontSize: hi.length > 22 ? 46 : 56, fontWeight: 700, lineHeight: 1.05, letterSpacing: -1, display: "flex" }}>
            {hi}
          </div>
          <div style={{ marginTop: 16, fontSize: 30, lineHeight: 1.3, opacity: 0.86, display: "flex", maxWidth: 520 }}>
            {headline(numbers)}
          </div>

          {stats.length > 0 && (
            <div style={{ marginTop: 36, display: "flex", gap: 40 }}>
              {stats.map((s) => (
                <div key={s.label} style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: 42, fontWeight: 700, lineHeight: 1, letterSpacing: -0.5 }}>{s.value}</span>
                  <span style={{ marginTop: 8, fontSize: 21, opacity: 0.72 }}>{s.label}</span>
                </div>
              ))}
            </div>
          )}

          <div style={{ marginTop: "auto", display: "flex" }}>
            <div style={{ display: "flex", alignItems: "center", height: 58, padding: "0 28px", borderRadius: 29, background: "#FFFFFF", color: BRAND, fontSize: 24, fontWeight: 700 }}>
              Hunt with me at gooddrops.xyz
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts: await fonts, headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
  );
}
