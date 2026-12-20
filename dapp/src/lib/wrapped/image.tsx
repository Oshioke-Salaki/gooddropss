// The two Wrapped images, drawn on the server from the same numbers:
//   story  1080x1920  saved from the app and sent through phone share sheets
//   card   1200x630   the preview X shows for a /wrapped link
// Images never ask Claude to write: they use stored words, or the hand-written
// set, so a crawler hitting a link can't spend anything.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { headers } from "next/headers";
import { MARK_G_TOP, MARK_G_BOTTOM, MARK_DROP, BRAND_SPARK } from "@/lib/brandMark";
import { getRedis } from "@/lib/redis";
import { getUserAvatar } from "@/lib/serverProfile";
import { kitColor, kitLayers, parseKitId } from "@/lib/avatarKit";
import { avatarColor, avatarSrc, resolveAvatar } from "@/lib/avatars";
import { avatarPng } from "@/lib/avatarPng";
import { loadWrapped } from "@/lib/wrapped/load";
import { hasYear, WRAPPED_YEAR, type WrappedStats } from "@/lib/wrapped/stats";
import { cardShare, COLORS, displayName, isSlideId, summaryStats } from "@/lib/wrapped/slides";

const BLUE = "#2727E2";
const LIME = "#C6F432";
const NAVY = "#160F3A";
const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;
const CACHE = { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" };

const fonts = Promise.all(["Regular", "Bold"].map((w) => readFile(join(process.cwd(), `assets/fonts/DMSans-${w}.ttf`))))
  .then(([regular, bold]) => [
    { name: "DM Sans", data: regular, weight: 400 as const, style: "normal" as const },
    { name: "DM Sans", data: bold, weight: 700 as const, style: "normal" as const },
  ])
  .catch(() => undefined);

const chest = readFile(join(process.cwd(), "public/treasure-chest-lg.png"))
  .then((b) => `data:image/png;base64,${b.toString("base64")}`)
  .catch(() => null);

/** DM Sans has no naira sign, so draw it: an N with two bars across. */
function Money({ text, size }: { text: string; size: number }) {
  if (!text.includes("\u20A6")) return <>{text}</>;
  const bar = Math.max(2, Math.round(size * 0.075));
  return (
    <>
      {text.split("\u20A6").map((part, i) => (
        <span key={i} style={{ display: "flex" }}>
          {i > 0 && (
            <span style={{ display: "flex", position: "relative", marginRight: size * 0.02 }}>
              N
              <span style={{ position: "absolute", left: -size * 0.06, right: -size * 0.06, top: size * 0.38, height: bar, background: "currentColor" }} />
              <span style={{ position: "absolute", left: -size * 0.06, right: -size * 0.06, top: size * 0.38 + bar * 2, height: bar, background: "currentColor" }} />
            </span>
          )}
          {part}
        </span>
      ))}
    </>
  );
}

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512">
      <path d={MARK_G_TOP} fill="#FFFFFF" />
      <path d={MARK_G_BOTTOM} fill="#FFFFFF" />
      <path d={MARK_DROP} fill={BRAND_SPARK} />
    </svg>
  );
}

interface Data {
  address: string;
  stats: WrappedStats | null;
  persona: string;
  name: string;
  avatar: string | null;
  fill: string;
  chest: string | null;
}

async function load(raw: string, avatarSize: number): Promise<Data> {
  const address = ADDR_RE.test(raw) ? raw.toLowerCase() : "";
  const redis = getRedis();
  const [w, preset] = await Promise.all([
    address && redis ? loadWrapped(redis, address, { allowWrite: false }).catch(() => null) : null,
    address ? getUserAvatar(address).catch(() => null) : null,
  ]);
  const stats = w && hasYear(w.stats) ? w.stats : null;

  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const kit = parseKitId(preset);
  const explorer = kit ? null : resolveAvatar(preset, address || "0x0");
  const layers = kit ? kitLayers(kit, 1024) : [avatarSrc(explorer!.character, explorer!.tone)];
  const fill = kit ? kitColor(kit) : avatarColor(explorer!.background);
  const png = await avatarPng(layers, fill, avatarSize, origin).catch(() => null);

  return {
    address,
    stats,
    persona: w?.words.persona ?? "The Fresh Hunter",
    name: stats ? displayName(stats, address) : address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "A hunter",
    avatar: png ? `data:image/png;base64,${png.toString("base64")}` : null,
    fill,
    chest: await chest,
  };
}

function Rays({ w, h, color, cx, cy }: { w: number; h: number; color: string; cx: number; cy: number }) {
  const n = 28, R = Math.max(w, h) * 1.6;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: "absolute", left: 0, top: 0 }}>
      {Array.from({ length: n }, (_, i) => {
        const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.5) / n) * Math.PI * 2;
        return <path key={i} d={`M${cx} ${cy} L${cx + R * Math.cos(a0)} ${cy + R * Math.sin(a0)} L${cx + R * Math.cos(a1)} ${cy + R * Math.sin(a1)} Z`} fill={color} />;
      })}
    </svg>
  );
}

const tint = (ink: string) => (ink === "#FFFFFF" ? "rgba(255,255,255,0.08)" : "rgba(22,15,58,0.08)");

function AvatarDisc({ d, size, ring = LIME }: { d: Data; size: number; ring?: string }) {
  return (
    <div style={{ width: size, height: size, borderRadius: size, background: ring, display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
      <div style={{ width: size * 0.86, height: size * 0.86, borderRadius: size, background: d.fill, display: "flex", overflow: "hidden" }}>
        {d.avatar && <img src={d.avatar} width={size * 0.86} height={size * 0.86} alt="" />}
      </div>
    </div>
  );
}

function Brand({ ink, size = 40 }: { ink: string; size?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: size * 0.45 }}>
      <div style={{ width: size * 1.5, height: size * 1.5, borderRadius: size * 0.45, background: ink === "#FFFFFF" ? "transparent" : BLUE, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Mark size={size * 1.4} />
      </div>
      <span style={{ fontSize: size, fontWeight: 700, letterSpacing: -0.8, color: ink }}>GoodDrops Wrapped {WRAPPED_YEAR}</span>
    </div>
  );
}

/** 1080x1920: one card, or the summary poster. */
export async function storyImage(raw: string, cardId?: string | null): Promise<ImageResponse> {
  const d = await load(raw, 220);
  const card = d.stats && isSlideId(cardId) ? cardShare(cardId, d.stats, d.persona) : null;
  if (card && isSlideId(cardId)) {
    const c = COLORS[cardId];
    const bigSize = card.big.length > 14 ? 120 : card.big.length > 8 ? 170 : 260;
    return new ImageResponse(
      (
        <div style={{ width: 1080, height: 1920, background: c.bg, color: c.ink, fontFamily: "DM Sans", display: "flex", flexDirection: "column", padding: "110px 90px 100px", position: "relative" }}>
          <Rays w={1080} h={1920} color={tint(c.ink)} cx={540} cy={1250} />
          <Brand ink={c.ink} />
          <div style={{ display: "flex", flexDirection: "column", marginTop: "auto", marginBottom: "auto" }}>
            <div style={{ display: "flex", fontSize: 56, fontWeight: 700, lineHeight: 1.15, letterSpacing: -1.5, opacity: 0.9, maxWidth: 860 }}>{card.kicker}</div>
            <div style={{ display: "flex", marginTop: 30, fontSize: bigSize, fontWeight: 700, lineHeight: 0.92, letterSpacing: -bigSize * 0.05, color: c.ink }}>{card.big}</div>
            {card.line && (
              <div style={{ display: "flex", alignSelf: "flex-start", marginTop: 48, padding: "22px 36px", borderRadius: 40, background: c.ink, color: c.bg, fontSize: 44, fontWeight: 700, letterSpacing: -1 }}>{card.line}</div>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
            <AvatarDisc d={d} size={150} ring={c.acc} />
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: -1 }}>{d.name}</span>
              <span style={{ fontSize: 32, fontWeight: 600, opacity: 0.75, marginTop: 6 }}>gooddrops.xyz/wrapped</span>
            </div>
          </div>
        </div>
      ),
      { width: 1080, height: 1920, fonts: await fonts, headers: CACHE },
    );
  }

  const stats = d.stats ? summaryStats(d.stats).slice(0, 8) : [];
  return new ImageResponse(
    (
      <div style={{ width: 1080, height: 1920, background: BLUE, color: "#FFFFFF", fontFamily: "DM Sans", display: "flex", flexDirection: "column", padding: "100px 80px 90px", position: "relative" }}>
        <Rays w={1080} h={1920} color="rgba(255,255,255,0.06)" cx={540} cy={560} />
        <Brand ink="#FFFFFF" />
        <div style={{ display: "flex", marginTop: 56, fontSize: 92, fontWeight: 700, lineHeight: 1, letterSpacing: -3.5 }}>That was my year.</div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 56, borderRadius: 56, overflow: "hidden", background: "#FFFFFF", color: NAVY, boxShadow: `22px 22px 0 ${LIME}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 34, background: NAVY, color: "#FFFFFF", padding: "48px 54px" }}>
            <AvatarDisc d={d} size={190} />
            <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
              <span style={{ fontSize: d.persona.length > 20 ? 62 : 74, fontWeight: 700, lineHeight: 1, letterSpacing: -2.5, color: LIME }}>{d.persona}</span>
              <span style={{ fontSize: 36, fontWeight: 600, opacity: 0.8, marginTop: 14 }}>{d.name}</span>
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap" }}>
            {stats.map((x, i) => (
              <div key={x.label} style={{ width: "50%", display: "flex", flexDirection: "column", padding: "34px 54px", borderTop: "3px solid #E7E6F3", borderRight: i % 2 === 0 ? "3px solid #E7E6F3" : "0" }}>
                <span style={{ display: "flex", whiteSpace: "nowrap", fontSize: x.value.length > 9 ? 62 : 76, fontWeight: 700, lineHeight: 1, letterSpacing: -3 }}><Money text={x.value} size={x.value.length > 9 ? 62 : 76} /></span>
                <span style={{ fontSize: 32, fontWeight: 600, opacity: 0.66, marginTop: 8 }}>{x.label}</span>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", background: BLUE, color: "#FFFFFF", padding: "26px 54px", fontSize: 32, fontWeight: 700 }}>
            <span>gooddrops.xyz/wrapped</span><span>{WRAPPED_YEAR}</span>
          </div>
        </div>
        <div style={{ display: "flex", marginTop: "auto", alignSelf: "center", height: 96, padding: "0 50px", borderRadius: 48, background: NAVY, alignItems: "center", fontSize: 38, fontWeight: 700 }}>
          Get yours at gooddrops.xyz/wrapped
        </div>
      </div>
    ),
    { width: 1080, height: 1920, fonts: await fonts, headers: CACHE },
  );
}

/** 1200x630: the link preview on X, for a card or the summary. */
export async function cardImage(raw: string, cardId?: string | null): Promise<ImageResponse> {
  const d = await load(raw, 380);
  const card = d.stats && isSlideId(cardId) ? cardShare(cardId, d.stats, d.persona) : null;
  const c = card && isSlideId(cardId) ? COLORS[cardId] : { bg: BLUE, ink: "#FFFFFF", acc: LIME };
  const stats = d.stats ? summaryStats(d.stats).slice(0, 3) : [];
  const big = card ? card.big : d.persona;
  const bigSize = big.length > 18 ? 58 : big.length > 10 ? 76 : 120;
  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, background: c.bg, color: c.ink, fontFamily: "DM Sans", display: "flex", alignItems: "center", padding: "0 70px", gap: 64, position: "relative" }}>
        <Rays w={1200} h={630} color={tint(c.ink)} cx={260} cy={315} />
        <AvatarDisc d={d} size={380} ring={c.acc} />
        <div style={{ flex: 1, height: 480, display: "flex", flexDirection: "column" }}>
          <Brand ink={c.ink} size={26} />
          <div style={{ display: "flex", marginTop: 40, fontSize: 32, fontWeight: 700, opacity: 0.86, lineHeight: 1.15 }}>{card ? card.kicker : `${d.name} is`}</div>
          <div style={{ display: "flex", marginTop: 10, fontSize: bigSize, fontWeight: 700, lineHeight: 0.98, letterSpacing: -bigSize * 0.04, color: card ? c.ink : LIME }}>{big}</div>
          {card ? (
            card.line ? <div style={{ display: "flex", marginTop: 22, fontSize: 30, fontWeight: 600, opacity: 0.86 }}>{card.line}</div> : null
          ) : stats.length > 0 && (
            <div style={{ display: "flex", gap: 40, marginTop: 30 }}>
              {stats.map((x) => (
                <div key={x.label} style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ display: "flex", fontSize: 40, fontWeight: 700, lineHeight: 1, letterSpacing: -1 }}><Money text={x.value} size={40} /></span>
                  <span style={{ marginTop: 8, fontSize: 21, opacity: 0.72 }}>{x.label}</span>
                </div>
              ))}
            </div>
          )}
          <div style={{ marginTop: "auto", display: "flex" }}>
            <div style={{ display: "flex", alignItems: "center", height: 56, padding: "0 28px", borderRadius: 28, background: c.ink, color: c.bg, fontSize: 24, fontWeight: 700 }}>
              See yours at gooddrops.xyz/wrapped
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts: await fonts, headers: CACHE },
  );
}
