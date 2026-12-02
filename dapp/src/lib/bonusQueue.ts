// A queue of fixed-size bonuses paid from the reward wallet, one per person.
// Shared by the first-drop bonus (lib/firstDrop) and the GoodCash invite bonus
// (lib/inviteBonus), so money moves through exactly one tested loop.
//
// Each person has one record (keyed by identity root) that walks
//   owed -> sending -> paid
// and an "owed" sorted set (score = when it was earned) that orders payment,
// oldest first.
//
// Fail-closed, the same order refPayout uses: the record is marked "sending"
// and counted BEFORE the transfer, and put back exactly as it was if the
// broadcast throws. A process killed mid-send leaves "sending" with no tx:
// an under-pay to settle by hand, never a double-pay.
//
// Server only.

import type { Redis } from "@upstash/redis";

export interface BonusRecord {
  root: string;
  /** Where the bonus goes. */
  wallet: string;
  /** Unix seconds it was earned. */
  at: number;
  status: "owed" | "sending" | "paid";
  tx?: string;
  paidAt?: number;
}

export interface BonusSender {
  balance(): Promise<bigint>;
  /** Broadcasts the transfer; resolves with its hash. Throws if nothing was sent. */
  transfer(to: string, wei: bigint): Promise<string>;
}

export interface BonusQueue {
  /** ZSET root -> earned at (sec): waiting to be paid. */
  owedKey: string;
  /** The person's record. */
  recordKey(root: string): string;
  /** Whole G$ per bonus. */
  amountG: number;
  /** Integer whole G$ sent so far (counted toward G$ circulated). */
  paidGKey: string;
}

export interface BonusPayoutResult {
  ok: boolean;
  reason?: string;
  paid: { root: string; to: string; tx: string }[];
  waiting: number;
  errors: { root: string; error: string }[];
}

/** Most bonuses one run sends; the rest wait for the next. */
export const BONUS_BATCH = 25;

const ADDR = /^0x[0-9a-f]{40}$/;

/** Read a record whether it was stored as JSON text or as an object. */
export async function readBonusRecord<T extends BonusRecord>(redis: Redis, key: string): Promise<T | null> {
  const raw = await redis.get<T | string>(key);
  if (!raw) return null;
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

/** Pay every queued bonus the wallet can cover, oldest first. */
export async function runBonusQueue(redis: Redis, sender: BonusSender, lockKey: string, q: BonusQueue): Promise<BonusPayoutResult> {
  const out: BonusPayoutResult = { ok: false, paid: [], waiting: 0, errors: [] };
  const queued = await redis.zrange<string[]>(q.owedKey, 0, BONUS_BATCH - 1);
  if (!queued.length) return { ...out, ok: true };

  // One sender of the reward wallet at a time, so two transfers never race for a nonce.
  const locked = await redis.set(lockKey, Date.now(), { nx: true, ex: 300 });
  if (locked !== "OK") return { ...out, reason: "another-run-in-progress", waiting: queued.length };

  const amountWei = BigInt(q.amountG) * 10n ** 18n;
  try {
    let bal = await sender.balance();
    for (const root of queued) {
      const rec = await readBonusRecord<BonusRecord>(redis, q.recordKey(root));
      if (!rec || rec.status !== "owed") { await redis.zrem(q.owedKey, root); continue; }
      if (!ADDR.test(String(rec.wallet).toLowerCase())) {
        // Should never happen (wallets are checked when the record is written),
        // but a bad address must never reach a transfer. Left owed for a human.
        out.errors.push({ root, error: "bad wallet on record" });
        out.waiting++;
        continue;
      }
      if (bal < amountWei) { out.reason = "wallet-short"; out.waiting++; continue; }

      // Mark first (see header).
      await redis.set(q.recordKey(root), JSON.stringify({ ...rec, status: "sending" }));
      await redis.zrem(q.owedKey, root);
      await redis.incrby(q.paidGKey, q.amountG);

      let tx: string;
      try {
        tx = await sender.transfer(rec.wallet, amountWei);
      } catch (e) {
        // Nothing left the wallet: put it back exactly as it was.
        await redis.set(q.recordKey(root), JSON.stringify(rec));
        await redis.zadd(q.owedKey, { score: rec.at, member: root });
        await redis.incrby(q.paidGKey, -q.amountG);
        out.errors.push({ root, error: (e as { shortMessage?: string; message?: string }).shortMessage ?? (e as Error).message });
        out.waiting++;
        continue;
      }
      bal -= amountWei;
      await redis.set(q.recordKey(root), JSON.stringify({ ...rec, status: "paid", tx, paidAt: Math.floor(Date.now() / 1000) }));
      out.paid.push({ root, to: rec.wallet, tx });
    }
    return { ...out, ok: true };
  } finally {
    await redis.del(lockKey);
  }
}
