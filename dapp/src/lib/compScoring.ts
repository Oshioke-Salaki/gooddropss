// The points competition's scoring rules, as pure functions (no I/O), so every
// rule is tested on its own. lib/competitionV2 gathers the facts and calls these.
//
//   drop points  = Σ over distinct verified people who claimed your drops:
//                    bigDropPoints if any one of your drops they claimed was ≥ bigDrop,
//                    else 1
//   claim points = distinct verified people whose drops you claimed
//   refer points = refWeight × people you referred during the window
//   shop points  = shopDayPoints × days you paid a live shop (≥ shopMinWei),
//                  at most shopMaxDays days; never your own shop
//   base         = drop + claim + refer + shop
//   network      = Σ over your active downline of weight × their base, where the
//                  weight depends on the level (1 or 2) AND on whether that person
//                  was referred during the window (bigger) or before it (smaller)
//   score        = base + network
//   closed circle = when set, each drop/claim pair above is scaled by
//                  circleWeigher (people who only play with each other earn
//                  little from each other); network uses the scaled base.

import {
  MIN_DROP_WEI_DEFAULT, REFERRAL_BONUS_WEIGHT_DEFAULT, DOWNLINE_WEIGHTS_DEFAULT,
  SHOP_MIN_WEI_DEFAULT, SHOP_MAX_DAYS_DEFAULT,
  type CompConfig,
} from "@/lib/competition";

export interface ScoringWeights {
  minDropWei: bigint;
  refWeight: number;
  /** Level-1 and level-2 network weights for people referred during the window. */
  l1New: number; l2New: number;
  /** The same for people referred before the window. */
  l1Old: number; l2Old: number;
  /** Drops at least this big earn bigPoints per person (null: off). */
  bigDropWei: bigint | null;
  bigPoints: number;
  /** Closed-circle rule: overlap share above which a pair starts to count less (null: off). */
  circleFull: number | null;
  /** Points per day with a shop payment (0: off), the smallest payment that counts, and the most days a race. */
  shopPoints: number;
  shopMinWei: bigint;
  shopMaxDays: number;
}

const clamp01 = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Read the weights from a config, with safe defaults for anything missing or junk. */
export function scoringWeights(cfg: CompConfig): ScoringWeights {
  const dw = cfg.downlineWeights?.length ? cfg.downlineWeights : DOWNLINE_WEIGHTS_DEFAULT;
  const lw = cfg.legacyDownlineWeights?.length ? cfg.legacyDownlineWeights : dw;
  let big: bigint | null = null;
  try { big = cfg.bigDropWei ? BigInt(cfg.bigDropWei) : null; } catch { big = null; }
  const bigPoints = typeof cfg.bigDropPoints === "number" && Number.isFinite(cfg.bigDropPoints) && cfg.bigDropPoints >= 1 ? cfg.bigDropPoints : 1;
  const refWeight = typeof cfg.referralBonusWeight === "number" && Number.isFinite(cfg.referralBonusWeight) && cfg.referralBonusWeight >= 0
    ? cfg.referralBonusWeight : REFERRAL_BONUS_WEIGHT_DEFAULT;
  return {
    minDropWei: BigInt(cfg.minDropWei ?? MIN_DROP_WEI_DEFAULT),
    refWeight,
    l1New: clamp01(dw[0]), l2New: clamp01(dw[1]),
    l1Old: clamp01(lw[0]), l2Old: clamp01(lw[1]),
    bigDropWei: big !== null && big > 0n ? big : null,
    bigPoints: big !== null && big > 0n ? bigPoints : 1,
    circleFull: typeof cfg.circleOverlap === "number" && cfg.circleOverlap >= 0 && cfg.circleOverlap < 1 ? cfg.circleOverlap : null,
    ...shopWeights(cfg),
  };
}

function shopWeights(cfg: CompConfig): Pick<ScoringWeights, "shopPoints" | "shopMinWei" | "shopMaxDays"> {
  const pts = typeof cfg.shopDayPoints === "number" && Number.isFinite(cfg.shopDayPoints) && cfg.shopDayPoints > 0 ? cfg.shopDayPoints : 0;
  let min = BigInt(SHOP_MIN_WEI_DEFAULT);
  try { if (cfg.shopMinWei) min = BigInt(cfg.shopMinWei); } catch { /* keep the default */ }
  const max = typeof cfg.shopMaxDays === "number" && Number.isFinite(cfg.shopMaxDays) && cfg.shopMaxDays >= 0
    ? Math.floor(cfg.shopMaxDays) : SHOP_MAX_DAYS_DEFAULT;
  return { shopPoints: pts, shopMinWei: min > 0n ? min : 1n, shopMaxDays: max };
}

export interface ShopPayment { payerRoot: string; ownerRoot: string; amountWei: bigint; day: string }

/**
 * Days each person paid a shop that count: a payment of at least shopMinWei to
 * a shop that isn't their own, one per Nigeria day, at most shopMaxDays.
 */
export function shopDays(payments: ShopPayment[], w: ScoringWeights): Map<string, number> {
  const days = new Map<string, Set<string>>();
  if (w.shopPoints <= 0) return new Map();
  for (const p of payments) {
    if (p.amountWei < w.shopMinWei || p.payerRoot === p.ownerRoot) continue;
    let s = days.get(p.payerRoot); if (!s) { s = new Set(); days.set(p.payerRoot, s); } s.add(p.day);
  }
  return new Map([...days].map(([r, s]) => [r, Math.min(s.size, w.shopMaxDays)]));
}

/** Below this many people in two players' combined circle, the closed-circle rule never applies. */
export const CIRCLE_MIN_PEOPLE = 5;

/**
 * The closed-circle rule. `contacts` holds, for each person, everyone they
 * dropped for or claimed from this season and in the month before it. For a pair (a, b), overlap is the
 * share of their combined circle (leaving out the two of them) that both know.
 *
 *   weight = 1                               when overlap ≤ full
 *          = (1 − overlap) / (1 − full)      above it, down to 0 at overlap 1
 *
 * Measured on this season: pairs inside a 28-person group that only traded
 * with itself had overlap 0.77–1.0; every other pair had a median of 0.33 and
 * 90% sat at 0.54 or below. So at full = 0.6 ordinary players keep their
 * points and a closed group earns next to nothing from itself. To get around
 * it a group must play as much with outsiders as with itself, which is play
 * the game wants anyway. Symmetric, so one cache entry per pair.
 */
export function circleWeigher(contacts: Map<string, Set<string>>, full: number | null): (a: string, b: string) => number {
  if (full === null) return () => 1;
  const none = new Set<string>();
  const cache = new Map<string, number>();
  return (a, b) => {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    const hit = cache.get(k);
    if (hit !== undefined) return hit;
    const na = contacts.get(a) ?? none, nb = contacts.get(b) ?? none;
    let shared = 0, union = 0;
    for (const x of na) if (x !== a && x !== b) { union++; if (nb.has(x)) shared++; }
    for (const x of nb) if (x !== a && x !== b && !na.has(x)) union++;
    const v = union < CIRCLE_MIN_PEOPLE ? 1 : Math.max(0, Math.min(1, (1 - shared / union) / (1 - full)));
    cache.set(k, v);
    return v;
  };
}

/** Is this one drop big? */
export function isBigDrop(amountWei: bigint, w: ScoringWeights): boolean {
  return w.bigDropWei !== null && amountWei >= w.bigDropWei;
}

/** Drop points from your claimers: each person once, big ones worth more, scaled by the closed-circle weight. */
export function dropPoints(claimers: { big: boolean; weight?: number }[], w: ScoringWeights): number {
  return claimers.reduce((t, c) => t + (c.big ? w.bigPoints : 1) * (c.weight ?? 1), 0);
}

export function basePoints(p: { dropPts: number; claims: number; refs: number; shopDays?: number }, w: ScoringWeights): number {
  return p.dropPts + p.claims + w.refWeight * p.refs + w.shopPoints * (p.shopDays ?? 0);
}

export interface NetworkInput {
  /** Base score of every verified, scored person. */
  base: Map<string, number>;
  /** Who referred each person (their referral account), if anyone. */
  parentOf: Map<string, string | null>;
  /** Who referred each PARENT, if anyone. */
  grandOf: Map<string, string | null>;
  /** Was this person referred during the window? (false when unknown: the smaller weight). */
  joinedInWindow(node: string): boolean;
  /** Only verified people earn or pass on network points. */
  verified: Set<string>;
  /**
   * Paused players (proven GPS faking). They earn nothing, but an honest person
   * they invited still counts for the person who invited THEM, as if the link
   * were an ordinary one.
   */
  paused?: Set<string>;
}

export interface NetworkResult {
  depth: Map<string, number>;
  /** Everyone in each person's network who contributed. */
  downline: Map<string, Set<string>>;
  /** Of `depth`, how much came from people referred during the window. */
  fresh: Map<string, number>;
}

/**
 * Credit each active person's base to their referrer (level 1) and their
 * referrer's referrer (level 2). Uses BASE, never network points, so nothing
 * cascades; never credits a node through itself (cycle guard).
 */
export function networkBonus(n: NetworkInput, w: ScoringWeights): NetworkResult {
  const depth = new Map<string, number>(), fresh = new Map<string, number>();
  const downline = new Map<string, Set<string>>();
  const add = (to: string, node: string, pts: number, isNew: boolean) => {
    if (pts <= 0) return;
    depth.set(to, (depth.get(to) ?? 0) + pts);
    if (isNew) fresh.set(to, (fresh.get(to) ?? 0) + pts);
    let s = downline.get(to); if (!s) { s = new Set(); downline.set(to, s); } s.add(node);
  };
  for (const [node, b] of n.base) {
    if (!(b > 0)) continue;
    const p1 = n.parentOf.get(node) ?? null;
    if (!p1 || p1 === node) continue;
    const p1Paused = !!n.paused?.has(p1);
    if (!n.verified.has(p1) && !p1Paused) continue;
    const isNew = n.joinedInWindow(node);
    if (!p1Paused) add(p1, node, (isNew ? w.l1New : w.l1Old) * b, isNew);
    const p2 = n.grandOf.get(p1) ?? null;
    if (!p2 || p2 === node || p2 === p1 || !n.verified.has(p2)) continue;
    add(p2, node, (isNew ? w.l2New : w.l2Old) * b, isNew);
  }
  return { depth, downline, fresh };
}

/**
 * Is the closed-circle rule touching someone enough to tell them? Only when it
 * takes at least 3 points and a tenth of what they'd have: smaller cuts come
 * and go as people play, and mentioning them only worries honest players.
 */
export function showCircleTip(cut: number, base: number): boolean {
  return cut >= 3 && cut >= 0.1 * (base + cut);
}

/** Two decimals, the way scores are shown and ranked. */
export const round2 = (n: number) => Math.round(n * 100) / 100;
