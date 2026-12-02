// Real-world wiring for lib/inviteBonus: the reward wallet and the board's reads.
//
// Server only.

import { getRedis, keys } from "@/lib/redis";
import { rewardSender } from "@/lib/rewardSender";
import type { BonusPayoutResult } from "@/lib/bonusQueue";
import {
  buildInviteBonusBoard, getInviteBonusConfig, inviteBonusSlots, inviteBonusUsed, runInviteBonusPayout,
  type IbEntry, type IbStats, type InviteBonusConfig, type InviteBonusRecord, type InviteBonusStatus,
} from "@/lib/inviteBonus";

/** Pay every welcome still owed. Shares the reward wallet's one payout lock. */
export async function payInviteBonuses(): Promise<BonusPayoutResult> {
  const redis = getRedis();
  if (!redis) return { ok: false, reason: "storage-unavailable", paid: [], waiting: 0, errors: [] };
  const sender = rewardSender();
  if (!sender) return { ok: false, reason: "reward-key-missing", paid: [], waiting: 0, errors: [] };
  return runInviteBonusPayout(redis, sender, keys.refPayoutLock(), await getInviteBonusConfig(redis));
}

/** Fire-and-forget from request paths: never throws, one short retry if another payout holds the lock. */
export async function tryInviteBonusPayout(): Promise<void> {
  try {
    let r = await payInviteBonuses();
    if (r.reason === "another-run-in-progress") {
      await new Promise((ok) => setTimeout(ok, 3000));
      r = await payInviteBonuses();
    }
    if (!r.ok && r.reason !== "another-run-in-progress") console.warn("[inviteBonus] payout skipped:", r.reason);
    if (r.reason === "wallet-short") console.error("[inviteBonus] reward wallet is short of G$; welcomes are waiting");
    if (r.errors.length) console.error("[inviteBonus] payout errors", r.errors);
  } catch (e) {
    console.error("[inviteBonus] payout failed", e);
  }
}

/** True when any welcome is still waiting to be paid (one cheap read). */
export async function inviteBonusesOwed(): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  const cfg = await getInviteBonusConfig(redis);
  return (await redis.zrange<string[]>(keys.ibOwed(cfg.id), 0, 0)).length > 0;
}

export interface InviteBonusBoard { cfg: InviteBonusConfig; entries: IbEntry[]; stats: IbStats }

/**
 * Everyone who brought someone in during the window, and who got the welcome.
 * Cost: one SMEMBERS, one pipelined ZRANGE per referrer, one MGET of records.
 */
export async function loadInviteBonusBoard(): Promise<InviteBonusBoard | null> {
  const redis = getRedis();
  if (!redis) return null;
  const cfg = await getInviteBonusConfig(redis);
  const [used, paidG, referrers] = await Promise.all([
    inviteBonusUsed(redis, cfg),
    redis.get<number | string>(keys.ibPaidG(cfg.id)),
    redis.smembers<string[]>(keys.compReferrers(cfg.id)),
  ]);
  const stats: IbStats = {
    referrals: 0, referrers: 0,
    slots: inviteBonusSlots(cfg), slotsUsed: Math.min(used, inviteBonusSlots(cfg)),
    paidWei: (BigInt(Math.max(0, Math.trunc(Number(paidG ?? 0)))) * 10n ** 18n).toString(),
    potWei: cfg.potWei,
  };
  if (!referrers?.length) return { cfg, entries: [], stats };

  const pipe = redis.pipeline();
  for (const r of referrers) pipe.zrange(keys.referralCredited(r), cfg.startsAt, cfg.endsAt - 1, { byScore: true, withScores: true });
  const raw = await pipe.exec<(string | number)[][]>();
  const rows: { referrer: string; invitee: string; at: number }[] = [];
  referrers.forEach((referrer, i) => {
    const flat = raw[i] ?? [];
    for (let j = 0; j < flat.length; j += 2) {
      const at = Number(flat[j + 1]);
      if (Number.isFinite(at)) rows.push({ referrer: referrer.toLowerCase(), invitee: String(flat[j]).toLowerCase(), at });
    }
  });

  const invitees = [...new Set(rows.map((r) => r.invitee))];
  const recs = invitees.length ? await redis.mget<(InviteBonusRecord | string | null)[]>(...invitees.map((r) => keys.ibRecord(cfg.id, r))) : [];
  const bonusOf = new Map<string, InviteBonusStatus>();
  invitees.forEach((r, i) => {
    let v = recs[i];
    if (typeof v === "string") { try { v = JSON.parse(v) as InviteBonusRecord; } catch { v = null; } }
    if (v && typeof v === "object" && v.status) bonusOf.set(r, v.status);
  });

  const entries = buildInviteBonusBoard(rows, bonusOf);
  stats.referrals = rows.length;
  stats.referrers = entries.length;
  return { cfg, entries, stats };
}

/** This person's own welcome, if they got one. */
export async function inviteBonusOf(root: string): Promise<InviteBonusRecord | null> {
  const redis = getRedis();
  if (!redis) return null;
  const cfg = await getInviteBonusConfig(redis);
  const raw = await redis.get<InviteBonusRecord | string>(keys.ibRecord(cfg.id, root));
  if (!raw) return null;
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw) as InviteBonusRecord; } catch { return null; }
}
