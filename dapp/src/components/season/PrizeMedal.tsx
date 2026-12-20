// The medal on the prize card: a ribbon and a struck disc with the place on it.
// Flat shapes only, so it stays crisp at any size. Gold, silver and bronze for
// the podium; a white medal with brand blue for 4th to 10th.
import { ordinal } from "@/lib/compPrize";

const TONES = {
  gold:   { rim: "#E2A100", face: "#FFC83D", ring: "#FFE08A", shine: "#FFE9A8", ink: "#6B4300" },
  silver: { rim: "#9DA5BA", face: "#DDE2EE", ring: "#F4F6FB", shine: "#F7F9FD", ink: "#363C57" },
  bronze: { rim: "#B0632A", face: "#E0965A", ring: "#F2C097", shine: "#F6D3B4", ink: "#4F2406" },
  blue:   { rim: "#B9B9FF", face: "#FFFFFF", ring: "#E3E3FF", shine: "#FFFFFF", ink: "#2727E2" },
} as const;

export function PrizeMedal({ rank, className }: { rank: number; className?: string }) {
  const t = rank === 1 ? TONES.gold : rank === 2 ? TONES.silver : rank === 3 ? TONES.bronze : TONES.blue;
  const place = ordinal(rank);
  const num = place.slice(0, -2), suf = place.slice(-2);
  return (
    <svg className={className} viewBox="0 0 160 196" role="img" aria-label={`${place} place medal`}>
      {/* ribbon: two straps meeting behind the disc */}
      <path d="M38 0h34l26 92-30 10z" fill="#FFFFFF" />
      <path d="M50 0h10l25 88-10 3z" fill="#FF9825" />
      <path d="M122 0H88L62 92l30 10z" fill="#E4E4FF" />
      <path d="M110 0h-10L75 88l10 3z" fill="#FF9825" opacity="0.85" />
      {/* the disc */}
      <circle cx="80" cy="130" r="62" fill={t.rim} />
      <circle cx="80" cy="130" r="55" fill={t.face} />
      <circle cx="80" cy="130" r="46" fill="none" stroke={t.ring} strokeWidth="3" />
      <path d="M38 118a44 44 0 0 1 52-34" fill="none" stroke={t.shine} strokeWidth="5" strokeLinecap="round" opacity="0.8" />
      {/* the place */}
      <text x="80" y="140" textAnchor="middle" fill={t.ink} style={{ font: "800 46px 'DM Sans', system-ui, sans-serif", letterSpacing: "-0.04em" }}>
        {num}<tspan dx="2" dy="-18" style={{ fontSize: "18px", letterSpacing: "0" }}>{suf}</tspan>
      </text>
      <text x="80" y="162" textAnchor="middle" fill={t.ink} style={{ font: "700 11px 'DM Sans', system-ui, sans-serif", letterSpacing: "0.22em" }}>PLACE</text>
    </svg>
  );
}
