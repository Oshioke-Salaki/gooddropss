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
  // Badges 2 tiers (rim colour = tier, stars = 1 to 5).
  mythic: ["#4A0A2C", "#D6336C", "#B8245A"],
  onyx:   ["#0E0E14", "#2E2E3A", "#23232D"],
};

/** Rim and stars for each tier, so a tier reads the same on every badge. */
export const TIER_LOOK = {
  common: ["teal", 1], rare: ["blue", 2], epic: ["purple", 3], legendary: ["gold", 4], mythic: ["mythic", 5], limited: ["onyx", 0],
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

  // ── Badges 2 ──────────────────────────────────────────────────────────────
  lanyard: () => `
    <path d="M38 22 L50 44 L62 22" fill="none" stroke="#3B8BE8" stroke-width="5" stroke-linejoin="round"/>
    <rect x="46" y="40" width="8" height="7" rx="1.5" fill="#9AA6B5"/>
    <rect x="33" y="45" width="34" height="32" rx="4.5" fill="#FFFFFF"/>
    <rect x="50" y="45" width="17" height="32" rx="4.5" fill="#E7ECF3"/>
    <rect x="33" y="45" width="34" height="8" rx="4" fill="#E8453C"/>
    <circle cx="50" cy="62" r="6" fill="#F7CD4A"/>
    <rect x="40" y="70" width="20" height="3" rx="1.5" fill="#9AA6B5"/>`,
  crowd: () => `
    <circle cx="33" cy="44" r="7" fill="#F2B48A"/><path d="M21 72 C21 60 27 54 33 54 C39 54 45 60 45 72 Z" fill="#3B8BE8"/>
    <circle cx="67" cy="44" r="7" fill="#F2B48A"/><path d="M55 72 C55 60 61 54 67 54 C73 54 79 60 79 72 Z" fill="#43955A"/>
    <circle cx="50" cy="38" r="9" fill="#FBC9A2"/><path d="M34 74 C34 58 42 50 50 50 C58 50 66 58 66 74 Z" fill="#E8453C"/>
    <path d="M50 50 C58 50 66 58 66 74 H50 Z" fill="#C93A32"/>`,
  stopwatch: () => `
    <rect x="45" y="20" width="10" height="6" rx="2" fill="#5B6B7C"/>
    <rect x="66" y="29" width="7" height="5" rx="2" transform="rotate(45 69.5 31.5)" fill="#5B6B7C"/>
    <circle cx="50" cy="54" r="23" fill="#FFFFFF"/>
    <path d="M50 31 A23 23 0 0 1 73 54 H50 Z" fill="#F2541B"/>
    <circle cx="50" cy="54" r="23" fill="none" stroke="#2F3C4A" stroke-width="4"/>
    <path d="M50 54 L50 38" stroke="#2F3C4A" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M50 54 L61 60" stroke="#2F3C4A" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="50" cy="54" r="3" fill="#2F3C4A"/>`,
  marquee: () => `
    <rect x="24" y="30" width="52" height="34" rx="5" fill="#E8453C"/>
    <rect x="50" y="30" width="26" height="34" rx="5" fill="#C93A32"/>
    <rect x="31" y="37" width="38" height="20" rx="3" fill="#FFF4C9"/>
    ${[0,1,2,3,4,5].map((i) => `<circle cx="${29 + i * 8.4}" cy="33.5" r="1.9" fill="#FFE57A"/><circle cx="${29 + i * 8.4}" cy="60.5" r="1.9" fill="#FFE57A"/>`).join("")}
    <path d="M41 42 h18 M38 47 h24 M43 52 h14" stroke="#C93A32" stroke-width="2.6" stroke-linecap="round"/>
    <rect x="34" y="64" width="5" height="12" fill="#5B6B7C"/><rect x="61" y="64" width="5" height="12" fill="#5B6B7C"/>`,
  broom: () => `
    <rect x="47" y="18" width="6" height="40" rx="3" transform="rotate(20 50 38)" fill="#9C5B2E"/>
    <path d="M38 56 L62 64 L64 80 C56 82 40 78 30 72 Z" fill="#F7CD4A"/>
    <path d="M50 60 L62 64 L64 80 C59 81 52 80 46 78 Z" fill="#E0A92A"/>
    <path d="M37 59 L61 67" stroke="#C93A32" stroke-width="3.5"/>
    <path d="M36 70 L34 76 M43 72 L42 79 M50 74 L50 80 M57 75 L58 80" stroke="#B9831C" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M70 30 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2z" fill="#FFFFFF"/>`,
  mic: () => `
    <path d="M30 22 L44 52 L56 52 L70 22 Z" fill="#FFF4C9" opacity="0.55"/>
    <rect x="42" y="30" width="16" height="26" rx="8" fill="#5B6B7C"/>
    <rect x="50" y="30" width="8" height="26" rx="4" fill="#465464"/>
    <path d="M43 36 h14 M43 41 h14 M43 46 h14" stroke="#2F3C4A" stroke-width="1.6"/>
    <path d="M37 50 C37 60 43 65 50 65 C57 65 63 60 63 50" fill="none" stroke="#2F3C4A" stroke-width="3.6" stroke-linecap="round"/>
    <rect x="48" y="64" width="4" height="9" fill="#2F3C4A"/>
    <rect x="39" y="72" width="22" height="5" rx="2.5" fill="#2F3C4A"/>`,
  calendar: () => `
    <rect x="27" y="30" width="46" height="44" rx="5" fill="#FFFFFF"/>
    <rect x="50" y="30" width="23" height="44" rx="5" fill="#E7ECF3"/>
    <rect x="27" y="30" width="46" height="12" rx="5" fill="#E8453C"/>
    <rect x="35" y="24" width="5" height="12" rx="2.5" fill="#2F3C4A"/><rect x="60" y="24" width="5" height="12" rx="2.5" fill="#2F3C4A"/>
    ${[0,1,2,3].map((r) => [0,1,2,3].map((c) => `<rect x="${32 + c * 9.5}" y="${46 + r * 6.5}" width="6" height="4" rx="1" fill="${r === 2 && c === 2 ? "#43955A" : "#C9D2DE"}"/>`).join("")).join("")}
    <path d="M44 58 l5 5 10 -11" fill="none" stroke="#2C8A4B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
  fireworks: () => `
    ${[0,45,90,135,180,225,270,315].map((a) => `<path d="M50 44 L50 24" transform="rotate(${a} 50 44)" stroke="${a % 90 ? "#FFE57A" : "#FF8A1F"}" stroke-width="3.4" stroke-linecap="round"/>`).join("")}
    ${[0,45,90,135,180,225,270,315].map((a) => `<circle cx="50" cy="21" r="2.6" transform="rotate(${a} 50 44)" fill="#FFFFFF"/>`).join("")}
    <circle cx="50" cy="44" r="6" fill="#FFF4C9"/>
    <circle cx="31" cy="68" r="2.2" fill="#FFE57A"/><circle cx="69" cy="70" r="2.2" fill="#FFE57A"/>
    <path d="M50 52 Q47 64 44 78" stroke="#FFE57A" stroke-width="2" stroke-dasharray="2 3" fill="none"/>`,
  ticket: () => `
    <g transform="rotate(-14 50 50)">
      <path d="M24 36 H76 V45 A5 5 0 0 0 76 55 V64 H24 V55 A5 5 0 0 0 24 45 Z" fill="#F7CD4A"/>
      <path d="M50 36 H76 V45 A5 5 0 0 0 76 55 V64 H50 Z" fill="#E8B533"/>
      <path d="M62 38 V62" stroke="#B9831C" stroke-width="1.8" stroke-dasharray="2.6 2.4"/>
      <path d="M41 42.5 l2.3 4.6 5.1.7 -3.7 3.6 .9 5.1 -4.6 -2.4 -4.6 2.4 .9 -5.1 -3.7 -3.6 5.1 -.7z" fill="#E8453C"/>
    </g>`,
  curtain: () => `
    <rect x="22" y="24" width="56" height="7" rx="2" fill="#9C5B2E"/>
    <path d="M24 31 H48 C46 46 40 60 28 72 H24 Z" fill="#E8453C"/>
    <path d="M76 31 H52 C54 46 60 60 72 72 H76 Z" fill="#C93A32"/>
    <path d="M30 31 C30 48 28 60 24 70 M38 31 C38 46 34 58 29 68" stroke="#B02A23" stroke-width="1.8" fill="none"/>
    <path d="M45 76 L50 60 L55 76 Z" fill="#FFF4C9"/>
    <rect x="22" y="74" width="56" height="5" rx="2" fill="#6B4416"/>`,
  wristband: () => `
    <g transform="rotate(16 50 50)">
      <path d="M30 30 H70 V38 A4 4 0 0 0 70 46 V54 H30 V46 A4 4 0 0 0 30 38 Z" fill="#3B8BE8"/>
      <path d="M60 32 V52" stroke="#FFFFFF" stroke-width="1.6" stroke-dasharray="2.4 2.2" stroke-opacity="0.8"/>
    </g>
    <g transform="rotate(-6 50 50)">
      <path d="M27 44 H73 V53 A5 5 0 0 0 73 63 V72 H27 V63 A5 5 0 0 0 27 53 Z" fill="#F7CD4A"/>
      <path d="M50 44 H73 V53 A5 5 0 0 0 73 63 V72 H50 Z" fill="#E8B533"/>
      <path d="M63 46 V70" stroke="#B9831C" stroke-width="1.8" stroke-dasharray="2.6 2.4"/>
      <path d="M43 51 l2.1 4.2 4.6.7 -3.3 3.2 .8 4.6 -4.2 -2.2 -4.2 2.2 .8 -4.6 -3.3 -3.2 4.6 -.7z" fill="#E8453C"/>
    </g>`,
  sunrise: () => `
    <circle cx="50" cy="60" r="15" fill="#FFD43B"/>
    <path d="M35 60 A15 15 0 0 1 50 45 V60 Z" fill="#FFE57A"/>
    ${[-60,-30,0,30,60].map((a) => `<path d="M50 40 V32" transform="rotate(${a} 50 60)" stroke="#FF8A1F" stroke-width="3.6" stroke-linecap="round"/>`).join("")}
    <rect x="22" y="60" width="56" height="16" fill="#3E9AA5"/>
    <path d="M28 66 h14 M50 70 h16 M34 74 h10" stroke="#BDE9EE" stroke-width="2.4" stroke-linecap="round"/>`,
  moon: () => `
    <path d="M58 24 A26 26 0 1 0 74 66 A21 21 0 1 1 58 24 Z" fill="#FFE57A"/>
    <path d="M58 24 A26 26 0 0 0 40 72 A26 26 0 0 0 74 66 A21 21 0 0 1 58 24 Z" fill="#F7CD4A" opacity="0.6"/>
    <path d="M66 30 l1.6 3.4 3.6 .5 -2.6 2.5 .6 3.6 -3.2 -1.7 -3.2 1.7 .6 -3.6 -2.6 -2.5 3.6 -.5z" fill="#FFFFFF"/>
    <circle cx="74" cy="46" r="1.8" fill="#FFFFFF"/><circle cx="62" cy="50" r="1.3" fill="#FFFFFF"/>`,
  tophat: () => `
    <rect x="36" y="28" width="28" height="36" rx="3" fill="#2F3C4A"/>
    <rect x="50" y="28" width="14" height="36" rx="3" fill="#232D38"/>
    <rect x="36" y="54" width="28" height="6" fill="#E8453C"/>
    <ellipse cx="50" cy="66" rx="24" ry="6" fill="#2F3C4A"/>
    ${[0,1,2].map((i) => `<circle cx="${38 + i * 12}" cy="${20 + (i === 1 ? -2 : 2)}" r="3.4" fill="#FFE57A"/>`).join("")}`,
  camera: () => `
    <rect x="25" y="36" width="50" height="34" rx="6" fill="#2F3C4A"/>
    <rect x="50" y="36" width="25" height="34" rx="6" fill="#232D38"/>
    <rect x="37" y="30" width="16" height="8" rx="2" fill="#2F3C4A"/>
    <circle cx="50" cy="53" r="12" fill="#5B6B7C"/>
    <circle cx="50" cy="53" r="8" fill="#3B8BE8"/>
    <circle cx="46.5" cy="49.5" r="2.6" fill="#FFFFFF"/>
    <rect x="64" y="40" width="7" height="4" rx="1.5" fill="#FFE57A"/>`,
  chain: () => `
    <rect x="20" y="40" width="28" height="18" rx="9" fill="none" stroke="#9AA6B5" stroke-width="6" transform="rotate(-25 34 49)"/>
    <rect x="52" y="42" width="28" height="18" rx="9" fill="none" stroke="#9AA6B5" stroke-width="6" transform="rotate(-25 66 51)"/>
    <path d="M48 36 l3 -7 M54 38 l6 -5 M47 64 l-2 7 M53 63 l5 6" stroke="#FFD43B" stroke-width="3" stroke-linecap="round"/>`,
  puzzle: () => `
    <path d="M30 34 H44 A6 6 0 1 1 56 34 H70 V48 A6 6 0 1 0 70 60 V74 H56 A6 6 0 1 0 44 74 H30 V60 A6 6 0 1 1 30 48 Z" fill="#4FA866"/>
    <path d="M50 34 H56 A6 6 0 0 0 56 34 H70 V48 A6 6 0 1 0 70 60 V74 H56 A6 6 0 1 0 50 74 Z" fill="#43955A"/>
    <path d="M45 50 C45 46 55 46 55 51 C55 55 50 55 50 59" fill="none" stroke="#FFFFFF" stroke-width="3.4" stroke-linecap="round"/>
    <circle cx="50" cy="65" r="2.2" fill="#FFFFFF"/>`,
  chest: () => `
    <path d="M28 44 C28 32 72 32 72 44 Z" fill="#9C5B2E"/>
    <rect x="28" y="44" width="44" height="28" rx="3" fill="#B86B35"/>
    <rect x="50" y="44" width="22" height="28" rx="3" fill="#9C5B2E"/>
    <rect x="28" y="44" width="44" height="5" fill="#E8B533"/>
    <rect x="46" y="46" width="8" height="10" rx="2" fill="#F7CD4A"/>
    <circle cx="40" cy="36" r="4" fill="#F7CD4A"/><circle cx="50" cy="33" r="4.4" fill="#FFE57A"/><circle cx="60" cy="36" r="4" fill="#F7CD4A"/>
    <path d="M36 24 l1.4 3 3 .4 -2.2 2.1 .5 3 -2.7 -1.4 -2.7 1.4 .5 -3 -2.2 -2.1 3 -.4z" fill="#FFFFFF"/>`,
  chessKing: () => `
    <path d="M47 18 h6 v5 h5 v5 h-5 v6 h-6 v-6 h-5 v-5 h5 z" fill="#F7CD4A"/>
    <path d="M38 38 C38 33 62 33 62 38 L58 50 H42 Z" fill="#FFFFFF"/>
    <path d="M50 34 C56 34 62 35 62 38 L58 50 H50 Z" fill="#E7ECF3"/>
    <path d="M42 50 H58 L61 66 H39 Z" fill="#FFFFFF"/>
    <path d="M50 50 H58 L61 66 H50 Z" fill="#E7ECF3"/>
    <rect x="34" y="66" width="32" height="9" rx="2.5" fill="#F7CD4A"/>
    <rect x="38" y="48" width="24" height="4" rx="2" fill="#F7CD4A"/>`,
  shield: () => `
    <path d="M50 22 L72 30 V48 C72 62 62 72 50 78 C38 72 28 62 28 48 V30 Z" fill="#3B8BE8"/>
    <path d="M50 22 L72 30 V48 C72 62 62 72 50 78 Z" fill="#2C6FC4"/>
    <path d="M38 40 h24 M38 40 v20 M62 40 v20 M38 50 h24" stroke="#FFFFFF" stroke-width="0" />
    <rect x="37" y="38" width="26" height="22" rx="3" fill="#FFFFFF"/>
    <rect x="37" y="38" width="26" height="6" rx="3" fill="#E8453C"/>
    <rect x="41" y="48" width="7" height="8" rx="1.5" fill="#43955A"/><rect x="52" y="48" width="7" height="8" rx="1.5" fill="#43955A"/>`,
  diamond: () => `
    <path d="M36 30 H64 L76 44 L50 76 L24 44 Z" fill="#8FE3F0"/>
    <path d="M24 44 H76 L50 76 Z" fill="#5CC7DA"/>
    <path d="M36 30 L44 44 L50 30 L56 44 L64 30" fill="none" stroke="#FFFFFF" stroke-width="1.6" stroke-opacity="0.8"/>
    <path d="M44 44 L50 76 L56 44" fill="none" stroke="#FFFFFF" stroke-width="1.4" stroke-opacity="0.6"/>
    <path d="M38 34 l4 6" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>`,
  skyline: () => `
    <rect x="24" y="44" width="12" height="30" fill="#5B6B7C"/>
    <rect x="38" y="30" width="14" height="44" fill="#3B8BE8"/>
    <rect x="45" y="30" width="7" height="44" fill="#2C6FC4"/>
    <rect x="54" y="38" width="10" height="36" fill="#5B6B7C"/>
    <rect x="66" y="48" width="10" height="26" fill="#9AA6B5"/>
    <rect x="43" y="22" width="4" height="9" fill="#2F3C4A"/>
    ${[0,1,2,3].map((r) => `<rect x="41" y="${35 + r * 9}" width="3" height="4" fill="#FFE57A"/><rect x="27" y="${49 + r * 6}" width="3" height="3" fill="#FFE57A"/><rect x="57" y="${43 + r * 7}" width="3" height="4" fill="#FFE57A"/>`).join("")}
    <rect x="22" y="73" width="56" height="4" rx="2" fill="#2F3C4A"/>`,
  backpack: () => `
    <path d="M40 30 C40 22 60 22 60 30" fill="none" stroke="#6B4416" stroke-width="4"/>
    <rect x="31" y="30" width="38" height="46" rx="10" fill="#E07A2C"/>
    <rect x="50" y="30" width="19" height="46" rx="10" fill="#C96A22"/>
    <rect x="37" y="52" width="26" height="18" rx="5" fill="#F28A3A"/>
    <rect x="37" y="56" width="26" height="3" fill="#A8501A"/>
    <rect x="47" y="58" width="6" height="5" rx="1" fill="#F7CD4A"/>
    <path d="M38 38 h24" stroke="#A8501A" stroke-width="3" stroke-linecap="round"/>`,
  globe: () => `
    <circle cx="50" cy="50" r="24" fill="#3B8BE8"/>
    <path d="M50 26 A24 24 0 0 1 50 74 Z" fill="#2C6FC4"/>
    <path d="M36 34 C42 36 44 42 40 46 C36 50 40 56 34 58 C30 54 28 46 30 40 Z" fill="#4FA866"/>
    <path d="M56 30 C62 32 66 38 62 42 C58 44 60 50 66 52 C70 58 64 66 58 68 C56 62 52 58 54 52 C50 46 52 38 56 30 Z" fill="#43955A"/>
    <ellipse cx="50" cy="50" rx="24" ry="9" fill="none" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="1.4"/>
    <path d="M50 26 V74" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="1.4"/>
    <path d="M70 26 C80 34 80 66 64 76" fill="none" stroke="#F7CD4A" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 4"/>`,
  bag: () => `
    <path d="M41 36 C41 24 59 24 59 36" fill="none" stroke="#2F3C4A" stroke-width="4" stroke-linecap="round"/>
    <path d="M29 36 H71 L67 76 H33 Z" fill="#E8453C"/>
    <path d="M50 36 H71 L67 76 H50 Z" fill="#C93A32"/>
    <circle cx="50" cy="56" r="9" fill="#F7CD4A"/>
    <path d="M53.5 52.5 C52.6 51.5 51.6 51.2 50.4 51.2 C48 51.2 46.5 53.1 46.5 55.4 C46.5 57.7 48.1 59.6 50.5 59.6 C52.4 59.6 53.8 58.4 54 56.4 H50.8" fill="none" stroke="#B9831C" stroke-width="1.8" stroke-linecap="round"/>`,
  boomerang: () => `
    <circle cx="50" cy="52" r="13" fill="#F7CD4A"/>
    <circle cx="50" cy="52" r="10" fill="#FFD43B"/>
    <path d="M54.5 47.5 C53.4 46.3 52.2 45.9 50.8 45.9 C47.9 45.9 46 48.2 46 51 C46 53.8 47.9 56.1 50.9 56.1 C53.2 56.1 54.9 54.6 55.2 52.2 H51.3" fill="none" stroke="#B9831C" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M30 40 A22 22 0 0 1 70 36" fill="none" stroke="#43955A" stroke-width="5" stroke-linecap="round"/>
    <path d="M70 36 l-9 -2 M70 36 l-3 8" stroke="#43955A" stroke-width="5" stroke-linecap="round"/>
    <path d="M70 64 A22 22 0 0 1 30 68" fill="none" stroke="#43955A" stroke-width="5" stroke-linecap="round"/>
    <path d="M30 68 l9 2 M30 68 l3 -8" stroke="#43955A" stroke-width="5" stroke-linecap="round"/>`,
  cup: () => `
    <path d="M42 22 C38 26 46 28 42 32 M52 22 C48 26 56 28 52 32" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-opacity="0.8"/>
    <path d="M64 44 C74 44 74 60 62 60" fill="none" stroke="#FFFFFF" stroke-width="4.5"/>
    <path d="M30 38 H66 L62 70 C61 74 58 76 54 76 H42 C38 76 35 74 34 70 Z" fill="#FFFFFF"/>
    <path d="M48 38 H66 L62 70 C61 74 58 76 54 76 H48 Z" fill="#E7ECF3"/>
    <rect x="31" y="47" width="34" height="9" fill="#9C5B2E"/>
    <path d="M44 51 c2 -3 5 -3 7 0" stroke="#F7CD4A" stroke-width="2" fill="none" stroke-linecap="round"/>`,
  storefront: () => `
    <rect x="28" y="42" width="44" height="34" fill="#FFFFFF"/>
    <rect x="50" y="42" width="22" height="34" fill="#E7ECF3"/>
    <path d="M24 30 H76 L74 44 H26 Z" fill="#E8453C"/>
    ${[0,1,2,3].map((i) => `<path d="M${30 + i * 13} 30 L${28 + i * 13 + 6.5} 30 L${28 + i * 13 + 6} 44 L${27 + i * 13} 44 Z" fill="#FFFFFF" opacity="0.9"/>`).join("")}
    ${[0,1,2,3].map((i) => `<path d="M${26 + i * 13} 44 a6.5 5 0 0 0 13 0" fill="${i % 2 ? "#FFFFFF" : "#E8453C"}"/>`).join("")}
    <rect x="33" y="54" width="14" height="22" rx="1.5" fill="#3B8BE8"/>
    <rect x="53" y="54" width="14" height="12" rx="1.5" fill="#8FE3F0"/>`,
  openSign: () => `
    <path d="M40 36 L50 24 L60 36" fill="none" stroke="#2F3C4A" stroke-width="2.6" stroke-linejoin="round"/>
    <circle cx="50" cy="24" r="2.8" fill="#9AA6B5"/>
    <rect x="26" y="36" width="48" height="30" rx="6" fill="#43955A"/>
    <rect x="50" y="36" width="24" height="30" rx="6" fill="#367C4B"/>
    <rect x="31" y="41" width="38" height="20" rx="4" fill="none" stroke="#FFFFFF" stroke-width="2"/>
    <circle cx="39" cy="51" r="4" fill="none" stroke="#FFFFFF" stroke-width="2.4"/>
    <path d="M46 47 v8 M46 47 h3 a2 2 0 0 1 0 4 h-3 M53 47 h5 M53 47 v8 h5 M53 51 h4 M61 55 v-8 l5 8 v-8" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`,
  heartShop: () => `
    <path d="M50 76 C30 62 22 52 22 41 C22 32 29 26 37 26 C43 26 47 29 50 34 C53 29 57 26 63 26 C71 26 78 32 78 41 C78 52 70 62 50 76 Z" fill="#E77BA8"/>
    <path d="M50 34 C53 29 57 26 63 26 C71 26 78 32 78 41 C78 52 70 62 50 76 Z" fill="#D86894"/>
    <rect x="38" y="44" width="24" height="18" fill="#FFFFFF"/>
    <path d="M35 38 H65 L63 46 H37 Z" fill="#FFF4C9"/>
    <rect x="46" y="50" width="8" height="12" rx="1" fill="#D86894"/>`,
  register: () => `
    <rect x="30" y="26" width="26" height="14" rx="2.5" fill="#2F3C4A"/>
    <rect x="33" y="29" width="20" height="8" rx="1.5" fill="#8FE3F0"/>
    <path d="M24 48 L30 40 H70 L76 48 Z" fill="#5B6B7C"/>
    <rect x="24" y="48" width="52" height="24" rx="3" fill="#9AA6B5"/>
    <rect x="50" y="48" width="26" height="24" rx="3" fill="#7E8A99"/>
    ${[0,1,2].map((r) => [0,1,2].map((c) => `<rect x="${30 + c * 7}" y="${52 + r * 5}" width="5" height="3" rx="1" fill="#FFFFFF"/>`).join("")).join("")}
    <rect x="56" y="54" width="14" height="12" rx="2" fill="#F7CD4A"/>
    <rect x="22" y="72" width="56" height="5" rx="2" fill="#2F3C4A"/>`,
  invite: () => `
    <circle cx="40" cy="42" r="9" fill="#FBC9A2"/><path d="M24 72 C24 58 32 52 40 52 C48 52 56 58 56 72 Z" fill="#3B8BE8"/>
    <path d="M40 52 C48 52 56 58 56 72 H40 Z" fill="#2C6FC4"/>
    <circle cx="66" cy="46" r="11" fill="#43955A"/>
    <path d="M66 40 V52 M60 46 H72" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round"/>`,
  megaphone: () => `
    <path d="M30 44 L58 30 V70 L30 56 Z" fill="#E8453C"/>
    <path d="M30 50 L58 50 V70 L30 56 Z" fill="#C93A32"/>
    <rect x="24" y="43" width="10" height="14" rx="3" fill="#2F3C4A"/>
    <path d="M36 57 L40 70 H47 L44 59" fill="#5B6B7C"/>
    <rect x="57" y="28" width="5" height="44" rx="2.5" fill="#F7CD4A"/>
    <path d="M68 40 C72 44 72 56 68 60 M73 34 C80 42 80 58 73 66" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>`,
  laurel: () => {
    const leaf = (cx, cy, a, fill) => `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="3.6" ry="7" transform="rotate(${a.toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${fill}"/>`;
    const out = [];
    for (let i = 0; i < 6; i++) {
      const deg = 255 - i * 22;                           // from the bottom, up the left side
      const t = deg * Math.PI / 180;
      const x = 50 + Math.cos(t) * 24, y = 50 - Math.sin(t) * 24;
      const a = 90 - deg;                                 // leaf lies along the curve
      out.push(leaf(x, y, a, "#4FA866"), leaf(100 - x, y, -a, "#3F8E57"));
    }
    return `${out.join("")}
    <path d="M38 58 L41 42 L48 51 L50 38 L52 51 L59 42 L62 58 Z" fill="#F7CD4A"/>
    <path d="M50 38 L52 51 L59 42 L62 58 H50 Z" fill="#E8B533"/>
    <rect x="38" y="57" width="24" height="7" rx="2.5" fill="#D39A22"/>
    <circle cx="50" cy="38" r="2.8" fill="#E8453C"/><circle cx="41" cy="42" r="2.2" fill="#3B8BE8"/><circle cx="59" cy="42" r="2.2" fill="#3B8BE8"/>`;
  },
  rocket: () => `
    <path d="M50 20 C62 30 64 46 60 62 H40 C36 46 38 30 50 20 Z" fill="#FFFFFF"/>
    <path d="M50 20 C62 30 64 46 60 62 H50 Z" fill="#E7ECF3"/>
    <circle cx="50" cy="40" r="6" fill="#3B8BE8"/><circle cx="48.5" cy="38.5" r="1.8" fill="#FFFFFF"/>
    <path d="M40 50 L30 62 L40 62 Z" fill="#E8453C"/><path d="M60 50 L70 62 L60 62 Z" fill="#C93A32"/>
    <path d="M43 62 H57 L54 72 C52 78 48 78 46 72 Z" fill="#FF8A1F"/>
    <path d="M46 62 H54 L52 70 C51 73 49 73 48 70 Z" fill="#FFD43B"/>`,
  star: () => `
    <path d="M50 22 l8.2 16.6 18.3 2.7 -13.2 12.9 3.1 18.2 -16.4 -8.6 -16.4 8.6 3.1 -18.2 -13.2 -12.9 18.3 -2.7z" fill="#F7CD4A"/>
    <path d="M50 22 l8.2 16.6 18.3 2.7 -13.2 12.9 3.1 18.2 -16.4 -8.6 z" fill="#E8B533"/>
    <path d="M44 38 l3 -5" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>`,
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
  const gold = rim === "onyx" ? `<circle cx="50" cy="50" r="44.5" fill="none" stroke="#E8B533" stroke-width="2"/><circle cx="50" cy="50" r="40" fill="none" stroke="#E8B533" stroke-opacity="0.6" stroke-width="1"/>` : "";
  return `<svg width="103" height="100" viewBox="0 0 103 100" fill="none" xmlns="http://www.w3.org/2000/svg">
<circle cx="53" cy="50" r="50" fill="${shadow}"/>
<circle cx="50" cy="50" r="50" fill="${ring}"/>
<circle cx="50" cy="50" r="40" fill="${face}"/>
<circle cx="50" cy="50" r="40" fill="none" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="1.2"/>
<circle cx="50" cy="50" r="46.5" fill="none" stroke="${shadow}" stroke-opacity="0.22" stroke-width="1"/>
${gold}<path d="${HIGHLIGHT}" fill="${shadow}" fill-opacity="0.2"/>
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

// Badges 2: rim and stars come from the tier, so every tier reads the same.
const BY_TIER = [
  ["crew", "common", "lanyard"], ["crowd-starter", "rare", "crowd"], ["rush-hour", "rare", "stopwatch"],
  ["full-house", "epic", "marquee"], ["clean-sweep", "epic", "broom"], ["main-stage", "legendary", "mic"],
  ["season-host", "legendary", "calendar"], ["festival-maker", "mythic", "fireworks"],
  ["front-row", "common", "ticket"], ["opening-act", "rare", "curtain"], ["festival-circuit", "epic", "wristband"],
  ["early-bird", "common", "sunrise"], ["night-owl", "rare", "moon"], ["hat-trick", "rare", "tophat"],
  ["photo-finish", "epic", "camera"], ["chain-breaker", "epic", "chain"], ["riddle-master", "epic", "puzzle"],
  ["jackpot", "legendary", "chest"], ["grandmaster", "mythic", "chessKing"],
  ["weekend-warrior", "rare", "shield"], ["unbreakable", "mythic", "diamond"],
  ["city-hopper", "rare", "skyline"], ["nomad", "legendary", "backpack"], ["globetrotter", "mythic", "globe"],
  ["first-spend", "common", "bag"], ["came-back", "common", "boomerang"], ["regular", "rare", "cup"],
  ["shop-hopper", "epic", "storefront"], ["open-for-business", "common", "openSign"],
  ["local-favourite", "epic", "heartShop"], ["busy-counter", "legendary", "register"],
  ["recruiter", "common", "invite"], ["ambassador", "epic", "megaphone"], ["kingmaker", "legendary", "laurel"],
  ["sponsor", "epic", "rocket"],
];
for (const [id, tier, icon] of BY_TIER) {
  const [rim, stars] = TIER_LOOK[tier];
  BADGES.push([id, rim, ICONS[icon](), stars]);
}
// One plain medallion per tier, for badges made in admin (no artwork of their own).
for (const [tier, [rim, stars]] of Object.entries(TIER_LOOK)) BADGES.push([`tier-${tier}`, rim, ICONS.star(), stars]);

for (const [id, rim, icon, tier] of BADGES) fs.writeFileSync(path.join(OUT, `${id}-badge.svg`), medallion(rim, icon, tier));
console.log(`wrote ${BADGES.length} badges to ${OUT}`);
