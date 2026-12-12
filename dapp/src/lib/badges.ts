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
  | { type: "claimed_places_at_least"; n: number; apartM: number };// found drops in n places this far apart

export interface BadgeDef {
  id: string;            // stable slug; custom defs must not collide with builtins
  name: string;
  emoji: string;
  description: string;
  rule: BadgeRule;
  builtin?: boolean;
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
  { id: "first-hunt",    name: "First Hunt",    emoji: "🎯", description: "Claimed your first drop",            rule: { type: "first_claim" },                       builtin: true },
  { id: "drop-maker",    name: "Drop Maker",    emoji: "🪂", description: "Created your first drop",            rule: { type: "first_drop" },                        builtin: true },
  { id: "speed-demon",   name: "Speed Demon",   emoji: "⚡", description: "Claimed within 5 min of creation",   rule: { type: "fast_claim_within", seconds: 300 },   builtin: true },
  { id: "whale",         name: "Whale",         emoji: "🐋", description: "Dropped 200+ G$ in one go",          rule: { type: "single_drop_at_least", g: 200 },      builtin: true },
  { id: "legend",        name: "Legend",        emoji: "👑", description: "Claimed a Legendary (200+ G$) drop", rule: { type: "claimed_single_at_least", g: 200 },   builtin: true },
  { id: "collector",     name: "Collector",     emoji: "🛡️", description: "Claimed 5 or more drops",            rule: { type: "claims_at_least", n: 5 },             builtin: true },
  { id: "pioneer",       name: "Pioneer",       emoji: "🏗️", description: "Created 10+ drops",                  rule: { type: "drops_at_least", n: 10 },             builtin: true },
  { id: "serial-hunter", name: "Serial Hunter", emoji: "🔟", description: "Claimed 10 drops",                   rule: { type: "claims_at_least", n: 10 },            builtin: true },
  { id: "hunt-machine",  name: "Hunt Machine",  emoji: "💯", description: "Claimed 50 drops",                   rule: { type: "claims_at_least", n: 50 },            builtin: true },
  { id: "money-magnet",  name: "Money Magnet",  emoji: "🧲", description: "Found 1,000+ G$ in total",           rule: { type: "gd_claimed_at_least", g: 1000 },      builtin: true },
  { id: "on-fire",       name: "On Fire",       emoji: "🔥", description: "Reached a 7-day hunting streak",     rule: { type: "streak_at_least", n: 7 },             builtin: true },
  // ── Dec 2026: more to chase. Ladders (finds, hiding, G$ found, streaks) so
  // the next badge is always in sight, and feats that reward the ways people
  // actually play. Appended only: ids are hashed on-chain and never change.
  { id: "centurion",        name: "Centurion",        emoji: "🏅", description: "Found 100 drops",                                rule: { type: "claims_at_least", n: 100 },                         builtin: true },
  { id: "legendary-hunter", name: "Legendary Hunter", emoji: "🏆", description: "Found 250 drops",                                rule: { type: "claims_at_least", n: 250 },                         builtin: true },
  { id: "patron",           name: "Patron",           emoji: "🎁", description: "Hid 50 drops for other people",                  rule: { type: "drops_at_least", n: 50 },                           builtin: true },
  { id: "philanthropist",   name: "Philanthropist",   emoji: "💝", description: "Hid 100 drops for other people",                 rule: { type: "drops_at_least", n: 100 },                          builtin: true },
  { id: "gold-rush",        name: "Gold Rush",        emoji: "🪙", description: "Found 5,000 G$ in total",                        rule: { type: "gd_claimed_at_least", g: 5000 },                    builtin: true },
  { id: "mother-lode",      name: "Mother Lode",      emoji: "💰", description: "Found 25,000 G$ in total",                       rule: { type: "gd_claimed_at_least", g: 25000 },                   builtin: true },
  { id: "unstoppable",      name: "Unstoppable",      emoji: "🔥", description: "Reached a 14-day hunting streak",                rule: { type: "streak_at_least", n: 14 },                          builtin: true },
  { id: "iron-hunter",      name: "Iron Hunter",      emoji: "🛡️", description: "Reached a 30-day hunting streak",                rule: { type: "streak_at_least", n: 30 },                          builtin: true },
  { id: "the-riddler",      name: "The Riddler",      emoji: "❓", description: "Solved a riddle drop",                            rule: { type: "claimed_riddle" },                                  builtin: true },
  { id: "crowd-pleaser",    name: "Crowd Pleaser",    emoji: "🎉", description: "Your drops were found by 25 different hunters",  rule: { type: "found_by_distinct", n: 25 },                        builtin: true },
  { id: "full-cycle",       name: "Full Cycle",       emoji: "🔄", description: "Found 10 drops and hid 10",                       rule: { type: "found_and_hid", n: 10 },                            builtin: true },
  { id: "beacon",           name: "Beacon",           emoji: "🗼", description: "One of your drops was found within 10 minutes",  rule: { type: "drop_found_within", seconds: 600 },                 builtin: true },
  { id: "endless-well",     name: "Endless Well",     emoji: "⛲", description: "Hid 5,000 G$ in total",                          rule: { type: "gd_dropped_at_least", g: 5000 },                    builtin: true },
  { id: "micro-funder",     name: "Micro Funder",     emoji: "🌱", description: "Hid 20 small drops (under 20 G$ each)",           rule: { type: "small_drops_at_least", g: 20, n: 20 },              builtin: true },
  { id: "event-host",       name: "Event Host",       emoji: "🎟️", description: "Hid a drop for an event",                         rule: { type: "created_event_drop" },                              builtin: true },
  { id: "wanderer",         name: "Wanderer",         emoji: "🧭", description: "Found drops in 5 places at least 2 km apart",     rule: { type: "claimed_places_at_least", n: 5, apartM: 2000 },     builtin: true },
];

const BUILTIN_IDS = new Set(BUILTIN_BADGES.map((b) => b.id));
export function isBuiltinBadgeId(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

// ── Pure evaluator ───────────────────────────────────────────────────────────

export interface BadgeInputs {
  /** identity-scoped drops this person CLAIMED (from the subgraph) */
  claimed: Drop[];
  /** identity-scoped drops this person CREATED */
  created: Drop[];
  /** best hunting streak (days) — 0 when unknown */
  bestStreak: number;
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
    case "claimed_places_at_least": {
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
    default: return null;
  }
}

/** Every badge id (from defs) this person is currently eligible for. */
export function evaluateBadges(defs: BadgeDef[], s: BadgeInputs): string[] {
  return defs.filter((d) => ruleSatisfied(d.rule, s)).map((d) => d.id);
}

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
    default:
      return false;
  }
}
