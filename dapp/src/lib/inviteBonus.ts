// The invite bonus: a sponsored referral competition. Every NEW person who joins
// GoodDrops through someone's invite gets a fixed G$ welcome the moment their
// referral counts, paid from a sponsor-funded pot, first come first served until
// the pot runs out. (December 2026: 6,000 G$ each from a 150,000 G$ pot, solely
// sponsored by GoodCash.)
//
// It sits beside the existing referral competition (lib/competitionReferral),
// not inside it: that one pays the REFERRER per referral; this one pays the
// person who was INVITED. Both are fed by the same moment, the referral ledger's
// onCredited hook (lib/referralDeps), so "counts" means exactly what it means
// everywhere else: a GoodDollar-verified human, new to GoodDrops, who has found
// or hidden their first drop, invited by someone other than themselves.
//
// Guarantees:
//   • One bonus per PERSON (identity root), however many wallets: SET NX record.
//   • Never more bonuses than the pot holds: a slot is taken with INCR and given
//     back if it overshoots, so the pot can't be overspent even by racing calls.
//   • Only referrals that count INSIDE the window.
//   • Paid by the shared bonus queue (lib/bonusQueue): fail-closed, never twice.
//
// Server only (no chain access here; the sender is injected).

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { readBonusRecord, runBonusQueue, type BonusPayoutResult, type BonusQueue, type BonusRecord, type BonusSender } from "@/lib/bonusQueue";
import type { CompPhase } from "@/lib/competition";

export interface InviteBonusConfig {
  id: string;
  startsAt: number;      // unix seconds (inclusive)
  endsAt: number;        // unix seconds (exclusive)
  potWei: string;        // the sponsor's pot
  perInviteWei: string;  // what each new person gets
  /** Who funds it, shown everywhere the bonus is mentioned. */
  sponsor: string;
}

const G = 10n ** 18n;

// December 2026, fully sponsored by GoodCash. Ends at the end of Fri 11 Dec (WAT).
// The live values sit in Redis (admin-editable); this is the fallback.
export const INVITE_BONUS_DEFAULT: InviteBonusConfig = {
  id: "invite-bonus-2026-12",
  startsAt: Math.floor(Date.parse("2026-12-02T17:00:00+01:00") / 1000),
  endsAt: Math.floor(Date.parse("2026-12-12T00:00:00+01:00") / 1000),
  potWei: (150_000n * G).toString(),
  perInviteWei: (6_000n * G).toString(),
  sponsor: "GoodCash",
};

export async function getInviteBonusConfig(redis: Redis): Promise<InviteBonusConfig> {
  try {
    const stored = await redis.get<Partial<InviteBonusConfig>>(keys.ibConfig());
    return stored ? { ...INVITE_BONUS_DEFAULT, ...stored } : INVITE_BONUS_DEFAULT;
  } catch {
    return INVITE_BONUS_DEFAULT;
  }
}

export async function setInviteBonusConfig(redis: Redis, patch: Partial<InviteBonusConfig>): Promise<InviteBonusConfig> {
  const next = { ...(await getInviteBonusConfig(redis)), ...patch };
  await redis.set(keys.ibConfig(), next);
  return next;
}

/** Whole G$ each new person gets. */
export function inviteBonusG(cfg: Pick<InviteBonusConfig, "perInviteWei">): number {
  return Number(BigInt(cfg.perInviteWei) / G);
}

/** How many people the pot can welcome (floor: it never overspends). */
export function inviteBonusSlots(cfg: Pick<InviteBonusConfig, "potWei" | "perInviteWei">): number {
  const per = BigInt(cfg.perInviteWei);
  return per > 0n ? Number(BigInt(cfg.potWei) / per) : 0;
}

export function inInviteBonusWindow(cfg: InviteBonusConfig, tsSec: number): boolean {
  return tsSec >= cfg.startsAt && tsSec < cfg.endsAt;
}

/** Time-based, plus an early end the moment the last slot is taken. */
export function inviteBonusPhase(cfg: InviteBonusConfig, nowSec: number, used: number): CompPhase {
  if (nowSec < cfg.startsAt) return "upcoming";
  if (nowSec >= cfg.endsAt) return "ended";
  if (used >= inviteBonusSlots(cfg)) return "ended";
  return "live";
}

/** Bonuses taken so far (0 when unknown). */
export async function inviteBonusUsed(redis: Redis, cfg: InviteBonusConfig): Promise<number> {
  const n = Number((await redis.get<number | string>(keys.ibUsed(cfg.id))) ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ── Registering a bonus ─────────────────────────────────────────────────────

export interface InviteBonusRecord extends BonusRecord {
  /** The referral account that invited them (for the board). */
  referrer: string;
}

export type InviteBonusOutcome =
  | { kind: "owed"; record: InviteBonusRecord }  // new: queued for payment
  | { kind: "already"; record: InviteBonusRecord | null } // this person already has one
  | { kind: "outside" }                           // the referral counted outside the window
  | { kind: "full" }                              // the pot is spoken for
  | { kind: "invalid" };                          // junk input, nothing written

const ADDR = /^0x[0-9a-f]{40}$/;

/**
 * Give this newly counted invitee their bonus, if the window and the pot allow.
 * Safe to call any number of times, concurrently: one record per person, and
 * the slot counter never ends above the pot's slots.
 */
export async function registerInviteBonus(
  redis: Redis,
  cfg: InviteBonusConfig,
  c: { inviteeRoot: string; wallet: string; referrer: string; at: number },
): Promise<InviteBonusOutcome> {
  const root = c.inviteeRoot.toLowerCase(), wallet = c.wallet.toLowerCase(), referrer = c.referrer.toLowerCase();
  if (!ADDR.test(root) || !ADDR.test(wallet) || !ADDR.test(referrer) || !Number.isFinite(c.at)) return { kind: "invalid" };
  if (!inInviteBonusWindow(cfg, c.at)) return { kind: "outside" };

  const recKey = keys.ibRecord(cfg.id, root);
  const existing = await readBonusRecord<InviteBonusRecord>(redis, recKey);
  if (existing) return { kind: "already", record: existing };

  const slots = inviteBonusSlots(cfg);
  if (slots <= 0) return { kind: "full" };
  // Take a slot. Overshooting means the pot is gone: hand it straight back.
  const used = await redis.incr(keys.ibUsed(cfg.id));
  if (used > slots) {
    await redis.incrby(keys.ibUsed(cfg.id), -1);
    return { kind: "full" };
  }

  const record: InviteBonusRecord = { root, wallet, referrer, at: c.at, status: "owed" };
  const won = await redis.set(recKey, JSON.stringify(record), { nx: true });
  if (won !== "OK") {
    // A racing call for the same person got there first: give the slot back.
    await redis.incrby(keys.ibUsed(cfg.id), -1);
    return { kind: "already", record: await readBonusRecord<InviteBonusRecord>(redis, recKey) };
  }
  await redis.zadd(keys.ibOwed(cfg.id), { score: c.at, member: root });
  return { kind: "owed", record };
}

// ── Paying ───────────────────────────────────────────────────────────────────

export function inviteBonusQueue(cfg: InviteBonusConfig): BonusQueue {
  return {
    owedKey: keys.ibOwed(cfg.id),
    recordKey: (root) => keys.ibRecord(cfg.id, root),
    amountG: inviteBonusG(cfg),
    paidGKey: keys.ibPaidG(cfg.id),
  };
}

/** Pay every queued welcome the wallet can cover, oldest first. */
export function runInviteBonusPayout(redis: Redis, sender: BonusSender, lockKey: string, cfg: InviteBonusConfig): Promise<BonusPayoutResult> {
  return runBonusQueue(redis, sender, lockKey, inviteBonusQueue(cfg));
}

// ── The board (pure) ────────────────────────────────────────────────────────

export type InviteBonusStatus = InviteBonusRecord["status"];

export interface IbInvitee { root: string; at: number; bonus: InviteBonusStatus | null }
export interface IbEntry { root: string; count: number; welcomed: number; lastAt: number; invitees: IbInvitee[] }
export interface IbStats {
  referrals: number;   // referrals counted in the window
  referrers: number;   // people who brought at least one
  slots: number;       // welcomes the pot can pay
  slotsUsed: number;   // welcomes given
  paidWei: string;     // G$ actually sent so far
  potWei: string;
}

/**
 * Rank referrers by how many people they brought in during the window, and
 * show which of those got the welcome. On a tie, whoever got there first stays
 * ahead, then a stable key so the order never shuffles between renders.
 */
export function buildInviteBonusBoard(
  rows: { referrer: string; invitee: string; at: number }[],
  bonusOf: Map<string, InviteBonusStatus>,
): IbEntry[] {
  const by = new Map<string, IbInvitee[]>();
  for (const r of rows) {
    let list = by.get(r.referrer);
    if (!list) { list = []; by.set(r.referrer, list); }
    list.push({ root: r.invitee, at: r.at, bonus: bonusOf.get(r.invitee) ?? null });
  }
  const entries: IbEntry[] = [];
  for (const [root, list] of by) {
    list.sort((a, b) => a.at - b.at || a.root.localeCompare(b.root));
    entries.push({
      root,
      count: list.length,
      welcomed: list.filter((i) => i.bonus !== null).length,
      lastAt: list[list.length - 1].at,
      invitees: list,
    });
  }
  entries.sort((a, b) => b.count - a.count || a.lastAt - b.lastAt || a.root.localeCompare(b.root));
  return entries;
}
