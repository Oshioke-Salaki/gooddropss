// Presence Badges — the status layer built on GPS-verified, identity-scoped
// claims. Design decisions that matter:
//
//  • Badges are evaluated LAZILY from the subgraph (identity-scoped claims +
//    created drops + streak), not in the claim hot-path. That means existing
//    hunters get their full history credited instantly at launch, evaluation
//    can't slow or break claiming, and the evaluator is a PURE function we can
//    unit-test exhaustively.
//  • Earned badges are append-only (a badge, once earned, is never revoked by
//    re-evaluation — rules may tighten later without stripping anyone).
//  • Builtin badges absorb the old "achievements" so there is ONE system.
//  • Custom badges/sets (event collections, venue badges) are admin-defined in
//    Redis and evaluated by the same engine.

import { keccak256, toBytes } from "viem";
import { parseDropHint, gpsToDeg } from "@/lib/utils";
import { cityOfDrop } from "@/lib/cities";
import { parseCashbackHint } from "@/lib/cashback/config";
import type { Drop } from "@/types";

// Badge type id used on-chain: uint256(keccak256(bytes(slug))). MUST match
// GoodDropsBadges.sol exactly, or a signed mint authorization won't verify.
export function badgeTypeId(slug: string): bigint {
  return BigInt(keccak256(toBytes(slug)));
}

// ── Rules ─────────────────────────────────────────────────────────────────────

export type BadgeRule =
  | { type: "first_claim" }
  | { type: "claims_at_least"; n: number }
  | { type: "gd_claimed_at_least"; g: number }
  | { type: "first_drop" }
  | { type: "drops_at_least"; n: number }
  | { type: "single_drop_at_least"; g: number }
  | { type: "claimed_single_at_least"; g: number }          // one find of ≥ g G$
  | { type: "fast_claim_within"; seconds: number }          // created → claimed fast
  | { type: "claimed_drop_in"; dropIds: string[] }          // event/quest sets
  | { type: "claimed_near"; lat: number; lng: number; radiusM: number } // venue
  | { type: "campaign_claims"; campaignId: string; n: number }
  | { type: "streak_at_least"; n: number }
  // Dec 2026 additions
  | { type: "gd_dropped_at_least"; g: number }                    // hid ≥ g G$ in total
  | { type: "claimed_riddle" }                                     // solved a riddle drop
  | { type: "found_by_distinct"; n: number }                       // your drops found by n different people
  | { type: "found_and_hid"; n: number }                           // found n AND hid n
  | { type: "drop_found_within"; seconds: number }                 // one of yours found this fast
  | { type: "small_drops_at_least"; g: number; n: number }         // hid n drops under g G$
  | { type: "created_event_drop" }                                 // hid a drop for an event
  | { type: "claimed_places_at_least"; n: number; apartM: number }// found drops in n places this far apart
  // Badges 2 (Dec 2026): hosts judged by how their events did, event goers,
  // hunting feats and places. Event facts come from lib/badgeEvents.
  | { type: "host_event_people"; n: number }                       // n different people found G$ at one of your events
  | { type: "host_clean_sweep"; minDrops: number }                  // every drop at one of your events found
  | { type: "host_first_hour"; n: number }                          // n finds in your event's first hour
  | { type: "cohosted_event" }                                      // co-hosted an event that people found G$ at
  | { type: "host_events_with_people"; events: number; people: number } // that many events, each with that many people
  | { type: "attended_events"; n: number }                          // found G$ at n different events
  | { type: "event_first_find" }                                    // made the first find at an event
  | { type: "finds_within"; n: number; seconds: number }            // n finds inside one window
  | { type: "claimed_local_hours"; from: number; to: number }       // a find between these local hours [from, to)
  | { type: "claimed_chain_last" }                                  // reached the last stop of a drop chain
  | { type: "riddles_at_least"; n: number }                         // solved n riddle drops
  | { type: "weekends_in_row"; n: number }                          // finds on n weekends in a row
  | { type: "cities_at_least"; n: number }                          // finds in n cities
  | { type: "countries_at_least"; n: number }                       // finds in n countries
  | { type: "paid_shops_at_least"; n: number }                      // paid at n different shops (not your own)
  | { type: "paid_same_shop_days"; n: number }                      // paid at one shop on n different days
  | { type: "cashback_collected"; n: number }                       // collected n cashbacks
  | { type: "shop_payments_at_least"; n: number }                   // one of your shops took n payments
  | { type: "shop_customers_at_least"; n: number }                  // one of your shops had n different customers
  | { type: "referrals_at_least"; n: number }                       // invited n friends who verified and played
  | { type: "sponsored_campaign" };                                 // ran a sponsored campaign people found G$ from

/** How hard a badge is to get. Limited badges have a fixed number of copies. */
export const BADGE_TIERS = ["common", "rare", "epic", "legendary", "mythic", "limited"] as const;
export type BadgeTier = (typeof BADGE_TIERS)[number];

/** Where a badge sits on the wall's filter. */
export const BADGE_CATEGORIES = ["hunting", "hiding", "streaks", "explorer", "events", "shops", "community", "limited"] as const;
export type BadgeCategory = (typeof BADGE_CATEGORIES)[number];

export interface BadgeDef {
  id: string;            // stable slug; custom defs must not collide with builtins
  name: string;
  emoji: string;
  description: string;
  rule: BadgeRule;
  builtin?: boolean;
  tier?: BadgeTier;
  category?: BadgeCategory;
  /** Limited badges: only this many people can ever hold it. */
  cap?: number;
}

export const CAP_MAX = 10_000;

/** A badge's tier: a capped badge is always Limited; older custom badges are Common. */
export function tierOf(d: Pick<BadgeDef, "tier" | "cap">): BadgeTier {
  if (d.cap) return "limited";
  return d.tier && d.tier !== "limited" ? d.tier : "common";
}

/** A badge's category: a capped badge is always Limited; older custom badges were event badges. */
export function categoryOf(d: Pick<BadgeDef, "category" | "cap">): BadgeCategory {
  if (d.cap) return "limited";
  return d.category ?? "events";
}

export interface BadgeSetDef {
  id: string;
  name: string;
  emoji: string;
  description: string;
  badgeIds: string[];
}

export const BADGE_ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

// ── Builtins (absorb the old achievements — one system, same thresholds) ─────

// The first seven mirror the legacy profile "achievements" one-for-one (same
// thresholds) so nobody loses status in the migration to badges.
export const BUILTIN_BADGES: BadgeDef[] = [
  { id: "first-hunt",    name: "First Hunt",    emoji: "🎯", description: "Claimed your first drop",            rule: { type: "first_claim" },                       builtin: true, tier: "common", category: "hunting" },
  { id: "drop-maker",    name: "Drop Maker",    emoji: "🪂", description: "Created your first drop",            rule: { type: "first_drop" },                        builtin: true, tier: "common", category: "hiding" },
  { id: "speed-demon",   name: "Speed Demon",   emoji: "⚡", description: "Claimed within 5 min of creation",   rule: { type: "fast_claim_within", seconds: 300 },   builtin: true, tier: "rare", category: "hunting" },
  { id: "whale",         name: "Whale",         emoji: "🐋", description: "Dropped 200+ G$ in one go",          rule: { type: "single_drop_at_least", g: 200 },      builtin: true, tier: "rare", category: "hiding" },
  { id: "legend",        name: "Legend",        emoji: "👑", description: "Claimed a Legendary (200+ G$) drop", rule: { type: "claimed_single_at_least", g: 200 },   builtin: true, tier: "epic", category: "hunting" },
  { id: "collector",     name: "Collector",     emoji: "🛡️", description: "Claimed 5 or more drops",            rule: { type: "claims_at_least", n: 5 },             builtin: true, tier: "common", category: "hunting" },
  { id: "pioneer",       name: "Pioneer",       emoji: "🏗️", description: "Created 10+ drops",                  rule: { type: "drops_at_least", n: 10 },             builtin: true, tier: "rare", category: "hiding" },
  { id: "serial-hunter", name: "Serial Hunter", emoji: "🔟", description: "Claimed 10 drops",                   rule: { type: "claims_at_least", n: 10 },            builtin: true, tier: "common", category: "hunting" },
  { id: "hunt-machine",  name: "Hunt Machine",  emoji: "💯", description: "Claimed 50 drops",                   rule: { type: "claims_at_least", n: 50 },            builtin: true, tier: "rare", category: "hunting" },
  { id: "money-magnet",  name: "Money Magnet",  emoji: "🧲", description: "Found 1,000+ G$ in total",           rule: { type: "gd_claimed_at_least", g: 1000 },      builtin: true, tier: "rare", category: "hunting" },
  { id: "on-fire",       name: "On Fire",       emoji: "🔥", description: "Reached a 7-day hunting streak",     rule: { type: "streak_at_least", n: 7 },             builtin: true, tier: "rare", category: "streaks" },
  // ── Dec 2026: more to chase. Ladders (finds, hiding, G$ found, streaks) so
  // the next badge is always in sight, and feats that reward the ways people
  // actually play. Appended only: ids are hashed on-chain and never change.
  { id: "centurion",        name: "Centurion",        emoji: "🏅", description: "Found 100 drops",                                rule: { type: "claims_at_least", n: 100 },                         builtin: true, tier: "epic", category: "hunting" },
  { id: "legendary-hunter", name: "Legendary Hunter", emoji: "🏆", description: "Found 250 drops",                                rule: { type: "claims_at_least", n: 250 },                         builtin: true, tier: "legendary", category: "hunting" },
  { id: "patron",           name: "Patron",           emoji: "🎁", description: "Hid 50 drops for other people",                  rule: { type: "drops_at_least", n: 50 },                           builtin: true, tier: "epic", category: "hiding" },
  { id: "philanthropist",   name: "Philanthropist",   emoji: "💝", description: "Hid 100 drops for other people",                 rule: { type: "drops_at_least", n: 100 },                          builtin: true, tier: "legendary", category: "hiding" },
  { id: "gold-rush",        name: "Gold Rush",        emoji: "🪙", description: "Found 5,000 G$ in total",                        rule: { type: "gd_claimed_at_least", g: 5000 },                    builtin: true, tier: "epic", category: "hunting" },
  { id: "mother-lode",      name: "Mother Lode",      emoji: "💰", description: "Found 25,000 G$ in total",                       rule: { type: "gd_claimed_at_least", g: 25000 },                   builtin: true, tier: "legendary", category: "hunting" },
  { id: "unstoppable",      name: "Unstoppable",      emoji: "🔥", description: "Reached a 14-day hunting streak",                rule: { type: "streak_at_least", n: 14 },                          builtin: true, tier: "epic", category: "streaks" },
  { id: "iron-hunter",      name: "Iron Hunter",      emoji: "🛡️", description: "Reached a 30-day hunting streak",                rule: { type: "streak_at_least", n: 30 },                          builtin: true, tier: "legendary", category: "streaks" },
  { id: "the-riddler",      name: "The Riddler",      emoji: "❓", description: "Solved a riddle drop",                            rule: { type: "claimed_riddle" },                                  builtin: true, tier: "rare", category: "hunting" },
  { id: "crowd-pleaser",    name: "Crowd Pleaser",    emoji: "🎉", description: "Your drops were found by 25 different hunters",  rule: { type: "found_by_distinct", n: 25 },                        builtin: true, tier: "epic", category: "hiding" },
  { id: "full-cycle",       name: "Full Cycle",       emoji: "🔄", description: "Found 10 drops and hid 10",                       rule: { type: "found_and_hid", n: 10 },                            builtin: true, tier: "rare", category: "hiding" },
  { id: "beacon",           name: "Beacon",           emoji: "🗼", description: "One of your drops was found within 10 minutes",  rule: { type: "drop_found_within", seconds: 600 },                 builtin: true, tier: "rare", category: "hiding" },
  { id: "endless-well",     name: "Endless Well",     emoji: "⛲", description: "Hid 5,000 G$ in total",                          rule: { type: "gd_dropped_at_least", g: 5000 },                    builtin: true, tier: "epic", category: "hiding" },
  { id: "micro-funder",     name: "Micro Funder",     emoji: "🌱", description: "Hid 20 small drops (under 20 G$ each)",           rule: { type: "small_drops_at_least", g: 20, n: 20 },              builtin: true, tier: "rare", category: "hiding" },
  { id: "event-host",       name: "Event Host",       emoji: "🎟️", description: "Hid a drop for an event",                         rule: { type: "created_event_drop" },                              builtin: true, tier: "common", category: "events" },
  { id: "wanderer",         name: "Wanderer",         emoji: "🧭", description: "Found drops in 5 places at least 2 km apart",     rule: { type: "claimed_places_at_least", n: 5, apartM: 2000 },     builtin: true, tier: "rare", category: "explorer" },
  // ── Badges 2 (Dec 2026). Appended only, like the rest: ids are permanent. ──
  // Event hosts, judged by how their events did (people counted once each).
  { id: "crew",             name: "Crew",             emoji: "", description: "Co-hosted an event where people found G$",          rule: { type: "cohosted_event" },                                  builtin: true, tier: "common",    category: "events" },
  { id: "crowd-starter",    name: "Crowd Starter",    emoji: "", description: "10 different people found G$ at one of your events", rule: { type: "host_event_people", n: 10 },                       builtin: true, tier: "rare",      category: "events" },
  { id: "rush-hour",        name: "Rush Hour",        emoji: "", description: "25 finds in the first hour of one of your events",  rule: { type: "host_first_hour", n: 25 },                         builtin: true, tier: "rare",      category: "events" },
  { id: "full-house",       name: "Full House",       emoji: "", description: "50 different people found G$ at one of your events", rule: { type: "host_event_people", n: 50 },                       builtin: true, tier: "epic",      category: "events" },
  { id: "clean-sweep",      name: "Clean Sweep",      emoji: "", description: "Every drop found at one of your events (20 or more drops)", rule: { type: "host_clean_sweep", minDrops: 20 },          builtin: true, tier: "epic",      category: "events" },
  { id: "main-stage",       name: "Main Stage",       emoji: "", description: "200 different people found G$ at one of your events", rule: { type: "host_event_people", n: 200 },                     builtin: true, tier: "legendary", category: "events" },
  { id: "season-host",      name: "Season Host",      emoji: "", description: "Hosted 5 events, each with 10 or more people",      rule: { type: "host_events_with_people", events: 5, people: 10 },  builtin: true, tier: "legendary", category: "events" },
  { id: "festival-maker",   name: "Festival Maker",   emoji: "", description: "Hosted 3 events, each with 100 or more people",     rule: { type: "host_events_with_people", events: 3, people: 100 }, builtin: true, tier: "mythic",    category: "events" },
  // Event goers.
  { id: "front-row",        name: "Front Row",        emoji: "", description: "Found G$ at an event",                              rule: { type: "attended_events", n: 1 },                           builtin: true, tier: "common",    category: "events" },
  { id: "opening-act",      name: "Opening Act",      emoji: "", description: "Made the first find at an event",                   rule: { type: "event_first_find" },                                builtin: true, tier: "rare",      category: "events" },
  { id: "festival-circuit", name: "Festival Circuit", emoji: "", description: "Found G$ at 5 different events",                    rule: { type: "attended_events", n: 5 },                           builtin: true, tier: "epic",      category: "events" },
  // Hunting feats.
  { id: "early-bird",       name: "Early Bird",       emoji: "", description: "Found a drop between 4 and 7 in the morning",       rule: { type: "claimed_local_hours", from: 4, to: 7 },             builtin: true, tier: "common",    category: "hunting" },
  { id: "night-owl",        name: "Night Owl",        emoji: "", description: "Found a drop between midnight and 4 in the morning", rule: { type: "claimed_local_hours", from: 0, to: 4 },           builtin: true, tier: "rare",      category: "hunting" },
  { id: "hat-trick",        name: "Hat Trick",        emoji: "", description: "Found 3 drops within one hour",                     rule: { type: "finds_within", n: 3, seconds: 3600 },               builtin: true, tier: "rare",      category: "hunting" },
  { id: "photo-finish",     name: "Photo Finish",     emoji: "", description: "Found a drop within a minute of it being hidden",   rule: { type: "fast_claim_within", seconds: 60 },                  builtin: true, tier: "epic",      category: "hunting" },
  { id: "chain-breaker",    name: "Chain Breaker",    emoji: "", description: "Reached the last stop of a drop chain",             rule: { type: "claimed_chain_last" },                              builtin: true, tier: "epic",      category: "hunting" },
  { id: "riddle-master",    name: "Riddle Master",    emoji: "", description: "Solved 10 riddle drops",                            rule: { type: "riddles_at_least", n: 10 },                         builtin: true, tier: "epic",      category: "hunting" },
  { id: "jackpot",          name: "Jackpot",          emoji: "", description: "Found a single drop of 1,000 G$ or more",          rule: { type: "claimed_single_at_least", g: 1000 },                builtin: true, tier: "legendary", category: "hunting" },
  { id: "grandmaster",      name: "Grandmaster",      emoji: "", description: "Found 1,000 drops",                                 rule: { type: "claims_at_least", n: 1000 },                        builtin: true, tier: "mythic",    category: "hunting" },
  // Streaks.
  { id: "weekend-warrior",  name: "Weekend Warrior",  emoji: "", description: "Found drops on 4 weekends in a row",                rule: { type: "weekends_in_row", n: 4 },                           builtin: true, tier: "rare",      category: "streaks" },
  { id: "unbreakable",      name: "Unbreakable",      emoji: "", description: "Reached a 100-day hunting streak",                  rule: { type: "streak_at_least", n: 100 },                         builtin: true, tier: "mythic",    category: "streaks" },
  // Explorer.
  { id: "city-hopper",      name: "City Hopper",      emoji: "", description: "Found drops in 3 cities",                           rule: { type: "cities_at_least", n: 3 },                           builtin: true, tier: "rare",      category: "explorer" },
  { id: "nomad",            name: "Nomad",            emoji: "", description: "Found drops in 6 cities",                           rule: { type: "cities_at_least", n: 6 },                           builtin: true, tier: "legendary", category: "explorer" },
  { id: "globetrotter",     name: "Globetrotter",     emoji: "", description: "Found drops in 2 countries",                        rule: { type: "countries_at_least", n: 2 },                        builtin: true, tier: "mythic",    category: "explorer" },
  // Shops: paying with G$, and running a shop.
  { id: "first-spend",      name: "First Spend",      emoji: "", description: "Paid at a shop with G$",                            rule: { type: "paid_shops_at_least", n: 1 },                       builtin: true, tier: "common",    category: "shops" },
  { id: "came-back",        name: "Came Back",        emoji: "", description: "Collected cashback at a shop",                      rule: { type: "cashback_collected", n: 1 },                        builtin: true, tier: "common",    category: "shops" },
  { id: "regular",          name: "Regular",          emoji: "", description: "Paid at the same shop on 5 different days",         rule: { type: "paid_same_shop_days", n: 5 },                       builtin: true, tier: "rare",      category: "shops" },
  { id: "shop-hopper",      name: "Shop Hopper",      emoji: "", description: "Paid at 10 different shops",                        rule: { type: "paid_shops_at_least", n: 10 },                      builtin: true, tier: "epic",      category: "shops" },
  { id: "open-for-business",name: "Open for Business",emoji: "", description: "Your shop took its first G$ payment",               rule: { type: "shop_payments_at_least", n: 1 },                    builtin: true, tier: "common",    category: "shops" },
  { id: "local-favourite",  name: "Local Favourite",  emoji: "", description: "50 different customers paid at your shop",          rule: { type: "shop_customers_at_least", n: 50 },                  builtin: true, tier: "epic",      category: "shops" },
  { id: "busy-counter",     name: "Busy Counter",     emoji: "", description: "Your shop took 500 G$ payments",                    rule: { type: "shop_payments_at_least", n: 500 },                  builtin: true, tier: "legendary", category: "shops" },
  // Community.
  { id: "recruiter",        name: "Recruiter",        emoji: "", description: "Invited a friend who verified and played",          rule: { type: "referrals_at_least", n: 1 },                        builtin: true, tier: "common",    category: "community" },
  { id: "ambassador",       name: "Ambassador",       emoji: "", description: "Invited 25 friends who verified and played",        rule: { type: "referrals_at_least", n: 25 },                       builtin: true, tier: "epic",      category: "community" },
  { id: "kingmaker",        name: "Kingmaker",        emoji: "", description: "Invited 100 friends who verified and played",       rule: { type: "referrals_at_least", n: 100 },                      builtin: true, tier: "legendary", category: "community" },
  { id: "sponsor",          name: "Sponsor",          emoji: "", description: "Ran a sponsored campaign that people found G$ from", rule: { type: "sponsored_campaign" },                             builtin: true, tier: "epic",      category: "community" },
];

const BUILTIN_IDS = new Set(BUILTIN_BADGES.map((b) => b.id));

const isTier = (t: unknown): t is BadgeTier => typeof t === "string" && (BADGE_TIERS as readonly string[]).includes(t);
const isCategory = (c: unknown): c is BadgeCategory => typeof c === "string" && (BADGE_CATEGORIES as readonly string[]).includes(c);
export const isCap = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= CAP_MAX;

/**
 * An admin-made badge as stored (JSON string or object), or null when it's
 * unusable. Unknown tier or category values are dropped rather than trusted.
 */
export function parseCustomDef(raw: unknown): BadgeDef | null {
  let d: Partial<BadgeDef> | null;
  try { d = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<BadgeDef> | null; } catch { return null; }
  if (!d || typeof d.id !== "string" || !BADGE_ID_RE.test(d.id) || isBuiltinBadgeId(d.id)) return null;
  if (typeof d.name !== "string" || !d.name || !isValidRule(d.rule)) return null;
  return {
    id: d.id,
    name: d.name,
    emoji: typeof d.emoji === "string" ? d.emoji : "",
    description: typeof d.description === "string" ? d.description : "",
    rule: d.rule,
    ...(isTier(d.tier) && d.tier !== "limited" ? { tier: d.tier } : {}),
    ...(isCategory(d.category) && d.category !== "limited" ? { category: d.category } : {}),
    ...(isCap(d.cap) ? { cap: d.cap } : {}),
  };
}
/** What a badge already has out in the world, for the cap checks below. */
export interface BadgeIssued {
  /** The stored def, if this is an edit. */
  existing: BadgeDef | null;
  /** People who hold it. */
  holders: number;
  /** Limited copies handed out. */
  issued: number;
}

/**
 * Check an admin upsert and build the def to store. Caps protect a promise made
 * to holders ("only 5 will ever exist"), so once anyone holds the badge a cap
 * can't be added (early holders would have no copy number), and once copies are
 * out it can only go up, never away or below what's been handed out.
 */
export function validateBadgeInput(b: unknown, was: BadgeIssued): { def: BadgeDef } | { error: string } {
  const x = (b ?? {}) as Record<string, unknown>;
  if (typeof x.id !== "string" || !BADGE_ID_RE.test(x.id)) return { error: "Invalid badge id (lowercase slug)" };
  if (isBuiltinBadgeId(x.id)) return { error: "That id belongs to a built-in badge" };
  if (typeof x.name !== "string" || !x.name.trim() || x.name.trim().length > 40) return { error: "Name required (max 40 chars)" };
  if (x.emoji !== undefined && x.emoji !== "" && (typeof x.emoji !== "string" || x.emoji.length > 8)) return { error: "Emoji max 8 characters" };
  if (typeof x.description !== "string" || x.description.length > 160) return { error: "Description max 160 chars" };
  if (!isValidRule(x.rule)) return { error: "Invalid rule" };
  if (x.tier !== undefined && x.tier !== null && x.tier !== "" && (!isTier(x.tier) || x.tier === "limited"))
    return { error: "Pick a tier from Common to Mythic (Limited comes from setting a number of copies)" };
  if (x.category !== undefined && x.category !== null && x.category !== "" && (!isCategory(x.category) || x.category === "limited"))
    return { error: "Unknown category" };
  const cap = x.cap === undefined || x.cap === null || x.cap === "" || x.cap === 0 ? null : x.cap;
  if (cap !== null && !isCap(cap)) return { error: `Copies must be a whole number from 1 to ${CAP_MAX.toLocaleString("en-US")}` };

  const oldCap = was.existing?.cap ?? null;
  if (cap !== null && oldCap === null && was.holders > 0)
    return { error: "People already hold this badge, so it can't become Limited. Make a new badge instead." };
  if (oldCap !== null && was.issued > 0) {
    if (cap === null) return { error: "Copies are already out, so this badge has to stay Limited" };
    if (cap < oldCap) return { error: `Copies are already out, so the number can only go up (now ${oldCap})` };
  }
  if (cap !== null && cap < was.issued) return { error: `${was.issued} copies are already out` };

  return {
    def: {
      id: x.id,
      name: x.name.trim(),
      emoji: typeof x.emoji === "string" ? x.emoji : "",
      description: x.description.trim(),
      rule: x.rule as BadgeRule,
      ...(isTier(x.tier) ? { tier: x.tier } : {}),
      ...(isCategory(x.category) ? { category: x.category } : {}),
      ...(cap !== null ? { cap } : {}),
    },
  };
}

export function isBuiltinBadgeId(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

// ── Pure evaluator ───────────────────────────────────────────────────────────

/** One event this person hosted or co-hosted (approved and started). */
export interface HostedEvent {
  /** Different people (identity roots, hosts left out) who found G$ there. */
  hunters: number;
  drops: number;
  claims: number;
  /** Finds in the first hour after the start. */
  firstHour: number;
  cohost: boolean;
}

/** From lib/badgeEvents. */
export interface EventFacts {
  hosted: HostedEvent[];
  /** Approved events this person found a host's drop at. */
  attended: number;
  /** Events where this person made the first find. */
  firstFinds: number;
}

/** From lib/badgeFacts. Shops owned by this person never count as shops they paid at. */
export interface ShopFacts {
  /** Different shops paid at. */
  paidShops: number;
  /** Most different days paid at one shop. */
  bestShopDays: number;
  /** Most payments one of their shops took. */
  ownedPayments: number;
  /** Most different customers (people) one of their shops had. */
  ownedCustomers: number;
}

export interface CommunityFacts {
  /** Friends invited who verified and played. */
  referrals: number;
  /** Sponsored campaigns that people found G$ from. */
  sponsored: number;
}

export interface BadgeInputs {
  /** identity-scoped drops this person CLAIMED (from the subgraph) */
  claimed: Drop[];
  /** identity-scoped drops this person CREATED */
  created: Drop[];
  /** best hunting streak (days) — 0 when unknown */
  bestStreak: number;
  /**
   * Facts from Redis. Left out when they couldn't be read: their rules then
   * report no progress and award nothing, never a guess.
   */
  events?: EventFacts;
  shops?: ShopFacts;
  community?: CommunityFacts;
  /** The seeding wallet, so cashback drops can be told apart. */
  seeder?: string;
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const toG = (wei: bigint) => Number(wei / 10n ** 18n);

export function ruleSatisfied(rule: BadgeRule, s: BadgeInputs): boolean {
  switch (rule.type) {
    case "first_claim":         return s.claimed.length >= 1;
    case "claims_at_least":     return s.claimed.length >= rule.n;
    case "gd_claimed_at_least": return s.claimed.reduce((sum, d) => sum + toG(d.amount), 0) >= rule.g;
    case "first_drop":          return s.created.length >= 1;
    case "drops_at_least":      return s.created.length >= rule.n;
    case "single_drop_at_least":return s.created.some((d) => toG(d.amount) >= rule.g);
    case "claimed_single_at_least": return s.claimed.some((d) => toG(d.amount) >= rule.g);
    case "fast_claim_within":
      return s.claimed.some(
        (d) => d.claimedAt > 0 && d.createdAt > 0 && d.claimedAt - d.createdAt <= rule.seconds,
      );
    case "streak_at_least":     return s.bestStreak >= rule.n;
    case "claimed_drop_in": {
      const wanted = new Set(rule.dropIds.map(String));
      return s.claimed.some((d) => wanted.has(d.id.toString()));
    }
    case "claimed_near":
      // Uses the DROP's on-chain coordinates (degrees × 1e6), so it works for
      // historical claims too — no dependency on stored user positions.
      return s.claimed.some((d) => {
        const lat = gpsToDeg(d.lat);
        const lng = gpsToDeg(d.lng);
        if (lat === 0 && lng === 0) return false; // private drops hide coords
        return haversineM(lat, lng, rule.lat, rule.lng) <= rule.radiusM;
      });
    case "campaign_claims": {
      const n = s.claimed.filter((d) => parseDropHint(d.hint).campaignId === rule.campaignId).length;
      return n >= rule.n;
    }
    case "gd_dropped_at_least":
    case "claimed_riddle":
    case "found_by_distinct":
    case "found_and_hid":
    case "drop_found_within":
    case "small_drops_at_least":
    case "created_event_drop":
    case "claimed_places_at_least":
    case "host_event_people":
    case "host_clean_sweep":
    case "host_first_hour":
    case "cohosted_event":
    case "host_events_with_people":
    case "attended_events":
    case "event_first_find":
    case "finds_within":
    case "claimed_local_hours":
    case "claimed_chain_last":
    case "riddles_at_least":
    case "weekends_in_row":
    case "cities_at_least":
    case "countries_at_least":
    case "paid_shops_at_least":
    case "paid_same_shop_days":
    case "cashback_collected":
    case "shop_payments_at_least":
    case "shop_customers_at_least":
    case "referrals_at_least":
    case "sponsored_campaign": {
      const p = ruleProgress(rule, s);
      return p !== null && p.have >= p.need;
    }
    default:
      return false; // unknown rule (defs from a newer version) — never award blind
  }
}

/** Places: count finds that are at least `apartM` from every place already counted. */
function distinctPlaces(drops: Drop[], apartM: number): number {
  const places: [number, number][] = [];
  for (const d of drops) {
    const lat = gpsToDeg(d.lat), lng = gpsToDeg(d.lng);
    if (lat === 0 && lng === 0) continue; // private drops hide coords
    if (places.every(([a, b]) => haversineM(lat, lng, a, b) >= apartM)) places.push([lat, lng]);
  }
  return places.length;
}

// ── Time and place helpers ──────────────────────────────────────────────────

const DAY_S = 86_400;
/** UTC offsets for the countries in lib/cities; elsewhere the sun's offset from the longitude. */
const COUNTRY_OFFSET_H: Record<string, number> = { Nigeria: 1, India: 5.5 };

/** Seconds to add to UTC for local time where a drop is; null for private drops (no coordinates). */
export function localOffsetS(d: Pick<Drop, "lat" | "lng">): number | null {
  const lat = gpsToDeg(d.lat), lng = gpsToDeg(d.lng);
  if (lat === 0 && lng === 0) return null;
  const city = cityOfDrop(d);
  const h = city && city.country in COUNTRY_OFFSET_H ? COUNTRY_OFFSET_H[city.country] : Math.round(lng / 15);
  return Math.round(h * 3600) || 0; // never -0
}

/** Most finds inside any window of `seconds`. */
export function bestWindow(times: number[], seconds: number): number {
  const t = times.filter((x) => x > 0).sort((a, b) => a - b);
  let best = 0;
  for (let i = 0, j = 0; j < t.length; j++) {
    while (t[j] - t[i] >= seconds) i++;
    best = Math.max(best, j - i + 1);
  }
  return best;
}

/** Longest run of weekends in a row with a find (local time; Nigeria time for private drops). */
export function weekendsInRow(drops: Drop[]): number {
  const weekends = new Set<number>();
  for (const d of drops) {
    if (!(d.claimedAt > 0)) continue;
    const day = Math.floor((d.claimedAt + (localOffsetS(d) ?? 3600)) / DAY_S);
    const weekday = (day + 4) % 7; // 1 Jan 1970 was a Thursday; 0 = Sunday, 6 = Saturday
    if (weekday === 6) weekends.add(day);
    else if (weekday === 0) weekends.add(day - 1);
  }
  const sats = [...weekends].sort((a, b) => a - b);
  let best = 0, run = 0;
  for (let i = 0; i < sats.length; i++) {
    run = i > 0 && sats[i] - sats[i - 1] === 7 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

function claimedInHours(drops: Drop[], from: number, to: number): boolean {
  return drops.some((d) => {
    if (!(d.claimedAt > 0)) return false;
    const off = localOffsetS(d);
    if (off === null) return false;
    const hour = Math.floor((((d.claimedAt + off) % DAY_S) + DAY_S) % DAY_S / 3600);
    return hour >= from && hour < to;
  });
}

function citiesOf(drops: Drop[]): { cities: number; countries: number } {
  const cities = new Set<string>(), countries = new Set<string>();
  for (const d of drops) {
    const c = cityOfDrop(d);
    if (c) { cities.add(c.id); countries.add(c.country); }
  }
  return { cities: cities.size, countries: countries.size };
}

function cashbackCollected(s: BadgeInputs): number {
  const seeder = s.seeder?.toLowerCase();
  if (!seeder) return 0;
  return s.claimed.filter((d) => d.dropper.toLowerCase() === seeder && parseCashbackHint(d.hint) !== null).length;
}

const flag = (b: boolean): BadgeProgress => ({ have: b ? 1 : 0, need: 1 });
const maxOf = (xs: number[]) => xs.reduce((m, x) => Math.max(m, x), 0);

export interface BadgeProgress { have: number; need: number }

/**
 * How far along a rule someone is, for "your next badge" (null when the rule
 * is a one-off with no meaningful count, like a fast claim).
 */
export function ruleProgress(rule: BadgeRule, s: BadgeInputs): BadgeProgress | null {
  const sum = (ds: Drop[]) => ds.reduce((t, d) => t + toG(d.amount), 0);
  switch (rule.type) {
    case "first_claim":          return { have: Math.min(1, s.claimed.length), need: 1 };
    case "first_drop":           return { have: Math.min(1, s.created.length), need: 1 };
    case "claims_at_least":      return { have: s.claimed.length, need: rule.n };
    case "drops_at_least":       return { have: s.created.length, need: rule.n };
    case "gd_claimed_at_least":  return { have: sum(s.claimed), need: rule.g };
    case "gd_dropped_at_least":  return { have: sum(s.created), need: rule.g };
    case "streak_at_least":      return { have: s.bestStreak, need: rule.n };
    case "claimed_riddle":       return { have: s.claimed.some((d) => parseDropHint(d.hint).hasRiddle) ? 1 : 0, need: 1 };
    case "created_event_drop":   return { have: s.created.some((d) => !!parseDropHint(d.hint).eventId) ? 1 : 0, need: 1 };
    case "found_by_distinct": {
      const zero = "0x0000000000000000000000000000000000000000";
      const who = new Set(s.created.filter((d) => d.status === 1 && d.claimer && d.claimer.toLowerCase() !== zero).map((d) => d.claimer.toLowerCase()));
      return { have: who.size, need: rule.n };
    }
    case "found_and_hid":        return { have: Math.min(s.claimed.length, s.created.length), need: rule.n };
    case "drop_found_within":
      return { have: s.created.some((d) => d.status === 1 && d.claimedAt > 0 && d.createdAt > 0 && d.claimedAt - d.createdAt <= rule.seconds) ? 1 : 0, need: 1 };
    case "small_drops_at_least": return { have: s.created.filter((d) => toG(d.amount) < rule.g).length, need: rule.n };
    case "claimed_places_at_least": return { have: distinctPlaces(s.claimed, rule.apartM), need: rule.n };
    case "finds_within":         return { have: Math.min(rule.n, bestWindow(s.claimed.map((d) => d.claimedAt), rule.seconds)), need: rule.n };
    case "claimed_local_hours":  return flag(claimedInHours(s.claimed, rule.from, rule.to));
    case "claimed_chain_last":   return flag(s.claimed.some((d) => parseDropHint(d.hint).isChainLast));
    case "riddles_at_least":     return { have: s.claimed.filter((d) => parseDropHint(d.hint).hasRiddle).length, need: rule.n };
    case "weekends_in_row":      return { have: weekendsInRow(s.claimed), need: rule.n };
    case "cities_at_least":      return { have: citiesOf(s.claimed).cities, need: rule.n };
    case "countries_at_least":   return { have: citiesOf(s.claimed).countries, need: rule.n };
    case "cashback_collected":   return s.seeder ? { have: cashbackCollected(s), need: rule.n } : null;
    // Facts from Redis: no facts, no progress (and no award).
    case "host_event_people":    return s.events ? { have: maxOf(s.events.hosted.map((e) => e.hunters)), need: rule.n } : null;
    case "host_first_hour":      return s.events ? { have: maxOf(s.events.hosted.map((e) => e.firstHour)), need: rule.n } : null;
    case "host_clean_sweep":     return s.events ? flag(s.events.hosted.some((e) => e.drops >= rule.minDrops && e.claims === e.drops)) : null;
    case "cohosted_event":       return s.events ? flag(s.events.hosted.some((e) => e.cohost && e.claims > 0)) : null;
    case "host_events_with_people":
      return s.events ? { have: s.events.hosted.filter((e) => e.hunters >= rule.people).length, need: rule.events } : null;
    case "attended_events":      return s.events ? { have: s.events.attended, need: rule.n } : null;
    case "event_first_find":     return s.events ? flag(s.events.firstFinds > 0) : null;
    case "paid_shops_at_least":  return s.shops ? { have: s.shops.paidShops, need: rule.n } : null;
    case "paid_same_shop_days":  return s.shops ? { have: s.shops.bestShopDays, need: rule.n } : null;
    case "shop_payments_at_least": return s.shops ? { have: s.shops.ownedPayments, need: rule.n } : null;
    case "shop_customers_at_least": return s.shops ? { have: s.shops.ownedCustomers, need: rule.n } : null;
    case "referrals_at_least":   return s.community ? { have: s.community.referrals, need: rule.n } : null;
    case "sponsored_campaign":   return s.community ? flag(s.community.sponsored > 0) : null;
    default: return null;
  }
}

/** Every badge id (from defs) this person is currently eligible for. */
export function evaluateBadges(defs: BadgeDef[], s: BadgeInputs): string[] {
  return defs.filter((d) => ruleSatisfied(d.rule, s)).map((d) => d.id);
}

const isCount = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100_000;

// Basic structural validation for admin-supplied custom defs.
export function isValidRule(r: unknown): r is BadgeRule {
  if (typeof r !== "object" || r === null) return false;
  const rule = r as Record<string, unknown>;
  switch (rule.type) {
    case "first_claim":
    case "first_drop":
      return true;
    case "claims_at_least":
    case "drops_at_least":
    case "streak_at_least":
      return typeof rule.n === "number" && rule.n >= 1 && rule.n <= 100000;
    case "gd_claimed_at_least":
    case "single_drop_at_least":
    case "claimed_single_at_least":
      return typeof rule.g === "number" && rule.g >= 1 && rule.g <= 1e9;
    case "fast_claim_within":
      return typeof rule.seconds === "number" && rule.seconds >= 10 && rule.seconds <= 86_400;
    case "claimed_drop_in":
      return Array.isArray(rule.dropIds) && rule.dropIds.length >= 1 && rule.dropIds.length <= 200 &&
        rule.dropIds.every((x) => typeof x === "string" && /^[0-9]{1,20}$/.test(x));
    case "claimed_near":
      return typeof rule.lat === "number" && Math.abs(rule.lat as number) <= 90 &&
        typeof rule.lng === "number" && Math.abs(rule.lng as number) <= 180 &&
        typeof rule.radiusM === "number" && (rule.radiusM as number) >= 20 && (rule.radiusM as number) <= 100_000;
    case "campaign_claims":
      return typeof rule.campaignId === "string" && (rule.campaignId as string).length > 0 &&
        typeof rule.n === "number" && (rule.n as number) >= 1;
    case "claimed_riddle":
    case "created_event_drop":
      return true;
    case "gd_dropped_at_least":
      return typeof rule.g === "number" && rule.g >= 1 && rule.g <= 1e9;
    case "found_by_distinct":
    case "found_and_hid":
      return typeof rule.n === "number" && rule.n >= 1 && rule.n <= 100000;
    case "drop_found_within":
      return typeof rule.seconds === "number" && rule.seconds >= 10 && rule.seconds <= 86_400;
    case "small_drops_at_least":
      return typeof rule.g === "number" && rule.g >= 1 && typeof rule.n === "number" && rule.n >= 1 && rule.n <= 100000;
    case "claimed_places_at_least":
      return typeof rule.n === "number" && rule.n >= 1 && rule.n <= 1000 &&
        typeof rule.apartM === "number" && rule.apartM >= 100 && rule.apartM <= 1_000_000;
    case "host_clean_sweep":
      return isCount(rule.minDrops);
    case "host_events_with_people":
      return isCount(rule.events) && isCount(rule.people);
    case "finds_within":
      return isCount(rule.n) && typeof rule.seconds === "number" && rule.seconds >= 10 && rule.seconds <= 30 * 86_400;
    case "claimed_local_hours":
      return Number.isInteger(rule.from) && Number.isInteger(rule.to) &&
        (rule.from as number) >= 0 && (rule.to as number) <= 24 && (rule.from as number) < (rule.to as number);
    case "host_event_people":
    case "host_first_hour":
    case "attended_events":
    case "riddles_at_least":
    case "weekends_in_row":
    case "cities_at_least":
    case "countries_at_least":
    case "paid_shops_at_least":
    case "paid_same_shop_days":
    case "cashback_collected":
    case "shop_payments_at_least":
    case "shop_customers_at_least":
    case "referrals_at_least":
      return isCount(rule.n);
    case "cohosted_event":
    case "event_first_find":
    case "claimed_chain_last":
    case "sponsored_campaign":
      return true;
    default:
      return false;
  }
}
