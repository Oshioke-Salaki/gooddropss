/**
 * Badge illustrations.
 *
 * Badge IDs are immutable: `badgeTypeId()` is keccak256 of the slug and MUST
 * match GoodDropsBadges.sol, so renaming an id would orphan every badge already
 * minted on-chain. Artwork is therefore mapped ONTO existing ids here rather
 * than the ids being renamed to match the filenames.
 *
 * Only mappings we're confident about are filled in — a wrong illustration is
 * worse than the emoji fallback. See the README note in
 * "Things we have to come back to.md" for the unmatched artwork.
 */
export const BADGE_ART: Record<string, string> = {
  // parachute + crate — "created your first drop"; matches the 🪂 it replaces
  "drop-maker": "/badges/genesis-drop-badge.svg",
  // whale → whale
  whale: "/badges/crypto-whale-badge.svg",
  // planted flag — "created 10+ drops", staking out territory
  pioneer: "/badges/territory-maker-badge.svg",
  // honey jar — "found 1,000+ G$ in total"
  "money-magnet": "/badges/honey-pot-badge.svg",
  // Dec 2026: the illustrated pieces that were waiting for a badge.
  "the-riddler": "/badges/the-riddler-badge.svg",
  "crowd-pleaser": "/badges/crowd-pleaser-badge.svg",
  "full-cycle": "/badges/full-cycle-badge.svg",
  beacon: "/badges/beacon-of-light-badge.svg",
  "endless-well": "/badges/endless-well-badge.svg",
  "micro-funder": "/badges/micro-funder-badge.svg",
  "event-host": "/badges/event-host-badge.svg",
  wanderer: "/badges/wilderness-badge.svg",
  // Medallions drawn by scripts/badge-art.mjs in the same construction
  // (ladders share an icon and climb through rim colours).
  ...Object.fromEntries([
    "first-hunt", "collector", "serial-hunter", "hunt-machine", "centurion", "legendary-hunter",
    "speed-demon", "legend", "on-fire", "unstoppable", "iron-hunter", "patron", "philanthropist",
    "gold-rush", "mother-lode",
    // Badges 2: drawn by the same script, rim colour and stars from the tier.
    "crew", "crowd-starter", "rush-hour", "full-house", "clean-sweep", "main-stage", "season-host", "festival-maker",
    "front-row", "opening-act", "festival-circuit", "early-bird", "night-owl", "hat-trick", "photo-finish",
    "chain-breaker", "riddle-master", "jackpot", "grandmaster", "weekend-warrior", "unbreakable",
    "city-hopper", "nomad", "globetrotter", "first-spend", "came-back", "regular", "shop-hopper",
    "open-for-business", "local-favourite", "busy-counter", "recruiter", "ambassador", "kingmaker", "sponsor",
  ].map((id) => [id, `/badges/${id}-badge.svg`])),
};

const TIERS = ["common", "rare", "epic", "legendary", "mythic", "limited"];


export function badgeArt(id: string): string | null {
  return BADGE_ART[id] ?? null;
}

/**
 * Artwork for any badge: its own, else the plain medallion for its tier (badges
 * made in admin have no artwork of their own). Never an emoji.
 */
export function badgeArtOrTier(id: string, tier?: string | null): string {
  return BADGE_ART[id] ?? `/badges/tier-${tier && TIERS.includes(tier) ? tier : "common"}-badge.svg`;
}
