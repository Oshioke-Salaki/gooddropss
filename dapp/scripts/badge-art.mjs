// Draws badge medallions in the same construction as the illustrated set in
// public/badges (offset shadow disc, rim, face, a soft top highlight, a flat
// two-tone icon with a darker copy underneath for depth).
//
//   node scripts/badge-art.mjs
//
// Writes public/badges/<id>-badge.svg for every badge listed below. Ladders
// share an icon and climb through rim colours, so tiers read at a glance.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/badges");

const HIGHLIGHT = "M100 50C100 43.4339 98.7067 36.9321 96.194 30.8658C93.6812 24.7995 89.9983 19.2876 85.3553 14.6447C80.7124 10.0017 75.2004 6.31876 69.1342 3.80602C63.0679 1.29329 56.5661 0 50 0C43.4339 0 36.9321 1.29329 30.8658 3.80602C24.7995 6.31876 19.2876 10.0017 14.6447 14.6447C10.0017 19.2876 6.31876 24.7996 3.80602 30.8658C1.29329 36.9321 0 43.4339 0 50L50 50H100Z";

// Rim tiers: [shadow, rim, face]
const RIM = {
  bronze: ["#8A5530", "#C98B5A", "#B87A4B"],
  silver: ["#7E8590", "#C9CED6", "#B5BBC5"],
  gold:   ["#9A6B12", "#E8B33E", "#D9A12E"],
  blue:   ["#15157F", "#3B3BE8", "#2C2CD0"],
  purple: ["#3E2463", "#7B4FC0", "#6A40AE"],
  teal:   ["#1D5E66", "#3E9AA5", "#348A94"],
  orange: ["#A8501A", "#F28A3A", "#E07A2C"],
  red:    ["#7A1F1F", "#D24A4A", "#BE3C3C"],
  steel:  ["#2B3440", "#5E6B7A", "#4F5B69"],
  mint:   ["#2E7D63", "#6FD9B8", "#5CC7A5"],
  pink:   ["#8E2F5A", "#E77BA8", "#D86894"],
  green:  ["#245B33", "#4FA866", "#43955A"],
};

// Icons on a 100×100 face, centred near (50, 50): flat, two or three tones,
// a light accent for shine. The depth copy underneath is added by medallion().
const ICONS = {
  magnifier: () => `
    <circle cx="45" cy="45" r="15" fill="#E6F6FB"/>
    <path d="M45 30a15 15 0 0 1 15 15H45Z" fill="#CBEAF4"/>
    <circle cx="45" cy="45" r="15" fill="none" stroke="#2F3C4A" stroke-width="5.5"/>
    <path d="M37.5 40.5a8.5 8.5 0 0 1 6-5.5" stroke="#FFFFFF" stroke-width="3.2" stroke-linecap="round" fill="none"/>
    <rect x="55" y="54" width="9" height="21" rx="4.5" transform="rotate(-45 59.5 64.5)" fill="#2F3C4A"/>
    <rect x="57.3" y="56" width="3" height="9" rx="1.5" transform="rotate(-45 59.5 64.5)" fill="#5B6B7C"/>`,
  map: () => `
    <path d="M26 34 L40 29 L58 35 L74 29 L74 66 L58 72 L40 66 L26 71 Z" fill="#F6E7BE"/>
    <path d="M40 29 L58 35 L58 72 L40 66 Z" fill="#E9D49C"/>
    <path d="M26 34 L40 29 L40 66 L26 71 Z" fill="#F9EFD3"/>
    <path d="M31 61 Q38 50 45 55 T57 48" fill="none" stroke="#9C5B2E" stroke-width="2.4" stroke-dasharray="3.2 3" stroke-linecap="round"/>
    <path d="M60 39 L68 47 M68 39 L60 47" stroke="#D2392E" stroke-width="4.2" stroke-linecap="round"/>
    <circle cx="33" cy="41" r="4.2" fill="none" stroke="#9C5B2E" stroke-width="1.4"/>
    <path d="M33 37.5 L34 41 L33 44.5 L32 41 Z" fill="#D2392E"/>`,
  trophy: () => `
    <path d="M30 33 H37 V39 C37 44 34 46 31 46 C27 46 26 41 30 33 Z" fill="none" stroke="#E0A92A" stroke-width="3.6"/>
    <path d="M70 33 H63 V39 C63 44 66 46 69 46 C73 46 74 41 70 33 Z" fill="none" stroke="#E0A92A" stroke-width="3.6"/>
    <path d="M36 29 H64 V41 C64 51 58 57 50 57 C42 57 36 51 36 41 Z" fill="#F7CD4A"/>
    <path d="M50 29 H64 V41 C64 51 58 57 50 57 Z" fill="#E8B533"/>
    <path d="M50 35.5 l2.3 4.6 5.1.7 -3.7 3.6 .9 5.1 -4.6 -2.4 -4.6 2.4 .9 -5.1 -3.7 -3.6 5.1 -.7z" fill="#FFF4C9"/>
    <rect x="46.5" y="56" width="7" height="8" fill="#D39A22"/>
    <rect x="38" y="63" width="24" height="9" rx="2.5" fill="#6B4416"/>
    <rect x="42" y="66" width="16" height="3" rx="1.5" fill="#F7CD4A"/>`,
  bolt: () => `
    <path d="M57 23 L34 54 H48 L42 77 L67 43 H53 L60 23 Z" fill="#FFD43B"/>
    <path d="M57 23 L48 54 H34 Z" fill="#FFE57A"/>
    <path d="M53 43 H67 L42 77 Z" fill="#F2B90F"/>`,
  crown: () => `
    <path d="M29 42 L39 53 L50 32 L61 53 L71 42 L67 63 H33 Z" fill="#F7CD4A"/>
    <path d="M50 32 L61 53 L71 42 L67 63 H50 Z" fill="#E8B533"/>
    <rect x="32" y="62" width="36" height="9" rx="2.5" fill="#D39A22"/>
    <circle cx="50" cy="32" r="3.8" fill="#E8453C"/><circle cx="29" cy="42" r="3.2" fill="#3B8BE8"/><circle cx="71" cy="42" r="3.2" fill="#3B8BE8"/>
    <circle cx="41" cy="66.5" r="2.2" fill="#3B8BE8"/><circle cx="50" cy="66.5" r="2.6" fill="#E8453C"/><circle cx="59" cy="66.5" r="2.2" fill="#3B8BE8"/>`,
  flame: () => `
    <path d="M50 22 C58 34 68 41 66 57 C65 68 58 76 50 76 C42 76 35 68 34 58 C33 48 40 43 43 35 C45 42 48 46 51 46 C49 38 48 30 50 22 Z" fill="#F2541B"/>
    <path d="M50 34 C55 42 62 47 61 58 C60 66 56 72 50 72 C44 72 39 66 39 59 C39 52 43 49 45 44 C46 48 48 51 51 51 C50 46 49 40 50 34 Z" fill="#FF8A1F"/>
    <path d="M50 48 C54 53 57 56 56.5 62 C56 67 53.5 70 50 70 C46.5 70 44 67 43.5 63 C43 59 46 56.5 47 53 C48 55.5 49 56.5 51 56.5 C50 54 49.5 51 50 48 Z" fill="#FFD43B"/>`,
  gift: () => `
    <rect x="33" y="47" width="34" height="26" rx="2.5" fill="#E8453C"/>
    <rect x="50" y="47" width="17" height="26" fill="#D0352C"/>
    <rect x="31" y="40" width="38" height="9" rx="2.5" fill="#C42F27"/>
    <rect x="46.5" y="40" width="7" height="33" fill="#F7CD4A"/>
    <path d="M50 40 C42 27 31 31 35 38 C37.5 42 45 41.5 50 40 Z" fill="#F7CD4A"/>
    <path d="M50 40 C58 27 69 31 65 38 C62.5 42 55 41.5 50 40 Z" fill="#E8B533"/>
    <circle cx="50" cy="40" r="3.4" fill="#D39A22"/>`,
  coins: () => `
    ${[0, 1, 2, 3].map((i) => `<rect x="27" y="${64 - i * 7}" width="27" height="8.5" rx="4.25" fill="${i % 2 ? "#E8B533" : "#F7CD4A"}"/>`).join("")}
    <circle cx="61" cy="49" r="15" fill="#E8B533"/>
    <circle cx="61" cy="49" r="12" fill="#F7CD4A"/>
    <path d="M65.5 44.5 C64 42.8 62.5 42.3 60.6 42.3 C56.7 42.3 54.3 45.3 54.3 49 C54.3 52.7 56.8 55.7 60.8 55.7 C63.8 55.7 66 53.8 66.4 50.6 H61" fill="none" stroke="#B9831C" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`,
};

/** A darker copy of an icon, for depth: every fill becomes the rim's shadow. */
function depth(svg, shade) {
  return svg.replace(/fill="#(?!FFFFFF)[0-9A-Fa-f]{6}"/g, `fill="${shade}"`).replace(/stroke="#[0-9A-Fa-f]{6}"/g, `stroke="${shade}"`);
}

/** Small stars along the bottom of the rim: a ladder badge's tier (1 to 5). */
function stars(n, color) {
  if (!n) return "";
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (i - (n - 1) / 2) * 0.27;              // spread along the arc
    const x = 50 + Math.sin(t) * 45, y = 50 + Math.cos(t) * 45;
    out.push(`<path transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(0.32)" d="M0 -9 l2.6 5.3 5.9 .9 -4.3 4.1 1 5.8 -5.2 -2.7 -5.2 2.7 1 -5.8 -4.3 -4.1 5.9 -.9z" fill="${color}"/>`);
  }
  return out.join("");
}

function medallion(rim, icon, tier = 0) {
  const [shadow, ring, face] = RIM[rim];
  return `<svg width="103" height="100" viewBox="0 0 103 100" fill="none" xmlns="http://www.w3.org/2000/svg">
<circle cx="53" cy="50" r="50" fill="${shadow}"/>
<circle cx="50" cy="50" r="50" fill="${ring}"/>
<circle cx="50" cy="50" r="40" fill="${face}"/>
<circle cx="50" cy="50" r="40" fill="none" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="1.2"/>
<circle cx="50" cy="50" r="46.5" fill="none" stroke="${shadow}" stroke-opacity="0.22" stroke-width="1"/>
<path d="${HIGHLIGHT}" fill="${shadow}" fill-opacity="0.2"/>
<g transform="translate(2 1.6)" opacity="0.5">${depth(icon, shadow)}</g>
<g>${icon}</g>
${stars(tier, "#FFF6D6")}
</svg>
`;
}

// [badge id, rim, icon, tier stars]
const BADGES = [
  ["first-hunt", "teal", ICONS.magnifier(), 0],
  ["collector", "bronze", ICONS.map(), 1],
  ["serial-hunter", "silver", ICONS.map(), 2],
  ["hunt-machine", "gold", ICONS.map(), 3],
  ["centurion", "blue", ICONS.map(), 4],
  ["legendary-hunter", "purple", ICONS.trophy(), 5],
  ["speed-demon", "orange", ICONS.bolt(), 0],
  ["legend", "blue", ICONS.crown(), 0],
  ["on-fire", "teal", ICONS.flame(), 1],
  ["unstoppable", "red", ICONS.flame(), 2],
  ["iron-hunter", "steel", ICONS.flame(), 3],
  ["patron", "mint", ICONS.gift(), 1],
  ["philanthropist", "pink", ICONS.gift(), 2],
  ["gold-rush", "green", ICONS.coins(), 1],
  ["mother-lode", "purple", ICONS.coins(), 2],
];

for (const [id, rim, icon, tier] of BADGES) fs.writeFileSync(path.join(OUT, `${id}-badge.svg`), medallion(rim, icon, tier));
console.log(`wrote ${BADGES.length} badges to ${OUT}`);
