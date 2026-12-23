import type { Redis } from "@upstash/redis";

// ── Drop competition (REACH) ─────────────────────────────────────────────────
// A time-boxed, real-money contest funded from the reward wallet. Everything the
// client shows is computed server-side from on-chain data + the referral map.
//
// Rules (all config-driven, admin-editable):
//   • You score by REACH: the number of DISTINCT GoodDollar-verified people who
//     CLAIMED a drop YOU created, in-window, worth ≥ minDrop. Each person counts
//     once — so trading G$ with the same friend all day gets you nowhere.
//   • A claimer you also REFERRED is worth an extra `referralBonusWeight` points.
//   • Both dropper and claimer must be verified (claiming is verification-gated
//     on-chain; droppers are verified in the scoring).
//   • The top N (one prize per `tiers` entry) split the pot, paid once at the end.

export interface CompConfig {
  id: string;
  startsAt: number;        // unix seconds (inclusive)
  endsAt: number;          // unix seconds (exclusive)
  potWei: string;          // total prize pool, stringified wei
  tiers: number[];         // whole-G$ prize per rank (index 0 = 1st place); length = paid places
  minDropWei?: string;         // a claimed drop only counts if it moved ≥ this much G$
  referralBonusWeight?: number; // points awarded per verified person referred in-window
  // Downline (network) bonus: you earn a fraction of your referees' base score,
  // and a smaller fraction of your referees' referees'. [level1, level2].
  // These weights apply to network members who were referred DURING the window.
  downlineWeights?: number[];
  // The same for network members referred BEFORE the window (your older team).
  // Smaller, so a fresh recruiter can compete with someone who referred hundreds
  // in past seasons, without ignoring that older team. Unset = same as above.
  legacyDownlineWeights?: number[];
  // Big drops: a person who claimed a drop of yours worth at least `bigDropWei`
  // counts `bigDropPoints` toward your drop points instead of 1. Unset = off.
  bigDropWei?: string;
  bigDropPoints?: number;
  // Closed-circle rule. A drop or claim between two people is worth less when
  // their circles of contacts overlap by more than this share (0..1), and
  // nothing when the circles are identical: a group that only plays with itself
  // can't farm points. Unset = off. See compScoring.circleWeigher.
  circleOverlap?: number;
  // Shop points: paying a shop on GoodDrops with G$ earns a little, since shops
  // aren't near everyone. Each Nigeria day with a payment of at least
  // `shopMinWei` to a live shop is `shopDayPoints`, up to `shopMaxDays` days a
  // race. Paying your own shop never counts. Unset or 0 points = off.
  shopDayPoints?: number;
  shopMinWei?: string;
  shopMaxDays?: number;
}

// Reach-mode defaults, applied when a stored config predates these fields.
export const MIN_DROP_WEI_DEFAULT = (100n * 10n ** 18n).toString(); // 100 G$
export const REFERRAL_BONUS_WEIGHT_DEFAULT = 1.5;
export const DOWNLINE_WEIGHTS_DEFAULT = [0.25, 0.1]; // 25% of L1's score, 10% of L2's
export const SHOP_MIN_WEI_DEFAULT = (50n * 10n ** 18n).toString(); // 50 G$
export const SHOP_MAX_DAYS_DEFAULT = 5;

// December 2026 POINTS competition. Times are WAT (UTC+1, Nigeria, no DST): from
// Wed 2 Dec to the end of Fri 11 Dec, 2026. Score = distinct people who claimed
// your drops (drop, a big drop counts double) + distinct people whose drops you
// claimed (claim) + people you referred in-window (refer, 3 points each) +
// network bonus (bigger for people you referred this season than for your older
// team). Top 10 split a 650,000 G$ pot, paid once at the end. Runs ALONGSIDE the
// GoodCash invite bonus (lib/inviteBonus); fully independent of it.
// The live values sit in Redis (admin-editable); these are the fallback.
export const COMP_DEFAULT: CompConfig = {
  // Bumping the id starts a clean participant/verification namespace: the safest
  // way to reset a season without deleting anything.
  id: "points-2026-12-02",
  startsAt: Math.floor(Date.parse("2026-12-02T17:00:00+01:00") / 1000),
  endsAt: Math.floor(Date.parse("2026-12-12T00:00:00+01:00") / 1000),
  potWei: (650_000n * 10n ** 18n).toString(),
  minDropWei: MIN_DROP_WEI_DEFAULT,
  referralBonusWeight: 3,
  downlineWeights: [0.4, 0.16],
  legacyDownlineWeights: [0.1, 0.04],
  bigDropWei: (200n * 10n ** 18n).toString(),
  bigDropPoints: 2,
  // 10 winners, sums to exactly 650,000 G$. Edit in the admin.
  tiers: [130_000, 90_000, 75_000, 65_000, 60_000, 50_000, 50_000, 45_000, 45_000, 40_000],
};

// Whole-G$ prize for a 1-indexed rank (0 if outside the tiers). Length of `tiers`
// is the number of paid places.
export function tierPrizeG(cfg: CompConfig, rank: number): number {
  return rank >= 1 && rank <= cfg.tiers.length ? cfg.tiers[rank - 1] : 0;
}

const CONFIG_KEY = "gd:comp:config";

async function readCompConfig(redis: Redis): Promise<CompConfig> {
  const stored = await redis.get<Partial<CompConfig>>(CONFIG_KEY);
  return stored ? { ...COMP_DEFAULT, ...stored } : COMP_DEFAULT;
}

/** The last config this instance read, so a storage blip never shows an old race. */
let lastConfig: CompConfig | null = null;

export async function getCompConfig(redis: Redis): Promise<CompConfig> {
  try {
    return (lastConfig = await readCompConfig(redis));
  } catch {
    return lastConfig ?? COMP_DEFAULT;
  }
}

export async function setCompConfig(redis: Redis, patch: Partial<CompConfig>): Promise<CompConfig> {
  // Read strictly: saving on top of a fallback would replace the live race.
  const next = { ...(await readCompConfig(redis)), ...patch };
  await redis.set(CONFIG_KEY, next);
  lastConfig = next;
  return next;
}

export type CompPhase = "upcoming" | "live" | "ended";

// Reach pays once at the end, so the pot never depletes during the run — the phase
// is purely time-based.
export function compPhase(cfg: CompConfig, nowSec: number): CompPhase {
  if (nowSec < cfg.startsAt) return "upcoming";
  if (nowSec >= cfg.endsAt) return "ended";
  return "live";
}

// True if `tsSec` falls inside the competition window.
export function inCompWindow(cfg: CompConfig, tsSec: number): boolean {
  return tsSec >= cfg.startsAt && tsSec < cfg.endsAt;
}

// ── Referral competition (runs alongside the points competition) ─────────────
// Flat rate per qualifying referral, first-come-first-served against a fixed pot:
//   • A referral counts only if it was CREDITED inside [startsAt, endsAt) — and
//     crediting already requires a GoodDollar-verified invitee who did a task.
//   • You unlock payment at `threshold` referrals; below that you earn nothing.
//   • Referrals are covered by the pot in the order they were credited, so the pot
//     can never be overspent. Once it's exhausted, later referrals don't earn.
// Everything is derived from the immutable referral ledger at read time — there is
// no mutable balance to corrupt, and two readers can never disagree.
export interface RefCompConfig {
  id: string;
  startsAt: number;        // unix seconds (inclusive)
  endsAt: number;          // unix seconds (exclusive)
  potWei: string;          // total prize pool, stringified wei
  perReferralWei: string;  // paid per covered referral
  threshold: number;       // referrals needed before ANY payout unlocks
  /**
   * Optional end-of-competition prizes in whole G$, 1st place first (paid by hand
   * at the close, on top of the per-referral pot). With a podium the race runs to
   * `endsAt` even once the pot is spent, and the board ranks by referral count.
   */
  podium?: number[];
  /** Optional co-sponsor shown on the board, e.g. "GoodCash". */
  sponsor?: string;
}

// Season 4 — REFERRAL competition. Same window as the points competition
// (Mon 16 Nov 09:00 → end of Wed 25 Nov, 2026 WAT).
// 650,000 G$ at 4,800 G$ each ⇒ 135 covered referrals (648,000 G$).
// Later seasons are set live through POST /api/comp/referrals/config (stored in
// Redis, which wins over this default).
export const REF_COMP_DEFAULT: RefCompConfig = {
  id: "referrals-2026-11-16",
  startsAt: Math.floor(Date.parse("2026-11-16T09:00:00+01:00") / 1000),
  endsAt: Math.floor(Date.parse("2026-11-26T00:00:00+01:00") / 1000),
  potWei: (650_000n * 10n ** 18n).toString(),
  perReferralWei: (4_800n * 10n ** 18n).toString(),
  threshold: 5,
};

/** The podium's total in wei ("0" without one). */
export function podiumWei(cfg: Pick<RefCompConfig, "podium">): string {
  return ((cfg.podium ?? []).reduce((t, g) => t + BigInt(Math.round(g)), 0n) * 10n ** 18n).toString();
}

const REF_CONFIG_KEY = "gd:comp:ref:config";

export async function getRefCompConfig(redis: Redis): Promise<RefCompConfig> {
  try {
    const stored = await redis.get<Partial<RefCompConfig>>(REF_CONFIG_KEY);
    return stored ? { ...REF_COMP_DEFAULT, ...stored } : REF_COMP_DEFAULT;
  } catch {
    return REF_COMP_DEFAULT;
  }
}

export async function setRefCompConfig(redis: Redis, patch: Partial<RefCompConfig>): Promise<RefCompConfig> {
  const next = { ...(await getRefCompConfig(redis)), ...patch };
  await redis.set(REF_CONFIG_KEY, next);
  return next;
}

// How many referrals the pot can cover in total (floor, so it never overspends).
export function coveredReferralSlots(cfg: RefCompConfig): number {
  const per = BigInt(cfg.perReferralWei);
  if (per <= 0n) return 0;
  return Number(BigInt(cfg.potWei) / per);
}

// Time-based, plus an early end once every pot slot is spoken for — unless there's
// a podium still to win, in which case the race runs to the end date.
export function refCompPhase(cfg: RefCompConfig, nowSec: number, coveredUsed: number): CompPhase {
  if (nowSec < cfg.startsAt) return "upcoming";
  if (nowSec >= cfg.endsAt) return "ended";
  if (!cfg.podium?.length && coveredUsed >= coveredReferralSlots(cfg)) return "ended"; // pot exhausted
  return "live";
}

export function inRefCompWindow(cfg: RefCompConfig, tsSec: number): boolean {
  return tsSec >= cfg.startsAt && tsSec < cfg.endsAt;
}
