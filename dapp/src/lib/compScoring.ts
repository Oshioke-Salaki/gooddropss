// The points competition's scoring rules, as pure functions (no I/O), so every
// rule is tested on its own. lib/competitionV2 gathers the facts and calls these.
//
//   drop points  = Σ over distinct verified people who claimed your drops:
//                    bigDropPoints if any one of your drops they claimed was ≥ bigDrop,
//                    else 1
//   claim points = distinct verified people whose drops you claimed
//   refer points = refWeight × people you referred during the window
//   base         = drop + claim + refer
//   network      = Σ over your active downline of weight × their base, where the
//                  weight depends on the level (1 or 2) AND on whether that person
//                  was referred during the window (bigger) or before it (smaller)
//   score        = base + network

import {
  MIN_DROP_WEI_DEFAULT, REFERRAL_BONUS_WEIGHT_DEFAULT, DOWNLINE_WEIGHTS_DEFAULT,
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
  };
}

/** Is this one drop big? */
export function isBigDrop(amountWei: bigint, w: ScoringWeights): boolean {
  return w.bigDropWei !== null && amountWei >= w.bigDropWei;
}

/** Drop points from your claimers: each person once, big ones worth more. */
export function dropPoints(claimers: { big: boolean }[], w: ScoringWeights): number {
  return claimers.reduce((t, c) => t + (c.big ? w.bigPoints : 1), 0);
}

export function basePoints(p: { dropPts: number; claims: number; refs: number }, w: ScoringWeights): number {
  return p.dropPts + p.claims + w.refWeight * p.refs;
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
    if (!p1 || p1 === node || !n.verified.has(p1)) continue;
    const isNew = n.joinedInWindow(node);
    add(p1, node, (isNew ? w.l1New : w.l1Old) * b, isNew);
    const p2 = n.grandOf.get(p1) ?? null;
    if (!p2 || p2 === node || p2 === p1 || !n.verified.has(p2)) continue;
    add(p2, node, (isNew ? w.l2New : w.l2Old) * b, isNew);
  }
  return { depth, downline, fresh };
}

/** Two decimals, the way scores are shown and ranked. */
export const round2 = (n: number) => Math.round(n * 100) / 100;
