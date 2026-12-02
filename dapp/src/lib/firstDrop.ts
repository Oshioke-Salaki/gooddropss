// First-drop bonus: a verified person's first drop earns them 200 G$ from the
// reward wallet. The nudge after their daily claim points them at it.
//
// Rules (one place, tested in firstDrop.test.ts):
//   • verified GoodDollar humans only, one bonus per PERSON (identity root),
//     however many wallets they use;
//   • only for someone whose first ever drop is on or after FIRST_DROP_SINCE:
//     people who dropped before the bonus existed already took the step;
//   • paid to the wallet that made the drop.
//
// Money moves fail-closed, the same way refPayout does: the record is marked
// "sending" BEFORE the transfer and rolled back to "owed" if the broadcast
// throws. A process killed mid-send leaves "sending" with no tx: an under-pay
// to settle by hand, never a double-pay. Sends share refPayout's lock, so two
// transfers from the reward wallet never race for the same nonce.
//
// Server only.

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { runBonusQueue, type BonusQueue, type BonusRecord, type BonusPayoutResult, type BonusSender } from "@/lib/bonusQueue";

export const FIRST_DROP_BONUS_G = 200;
export const FIRST_DROP_BONUS_WEI = BigInt(FIRST_DROP_BONUS_G) * 10n ** 18n;
/** 24 Nov 2026 00:00 UTC, when the bonus started. */
export const FIRST_DROP_SINCE = 1_795_478_400;

/**
 * What a wallet sees:
 *   offer       verified, never dropped: the bonus is there for the taking
 *   owed        first drop made, 200 G$ queued (wallet short or a send pending)
 *   sending     transfer in flight
 *   paid        sent (tx set)
 *   done        dropped before the bonus existed, or the bonus went to another
 *               of their wallets: nothing to offer
 *   unverified  not a verified human yet
 */
export type FirstDropStatus = "offer" | "owed" | "sending" | "paid" | "done" | "unverified";

export interface FirstDropRecord extends BonusRecord {
  /** The drop that earned it. `wallet` is the wallet that made it: the bonus goes there. */
  dropId: string;
}

export interface FirstDropView {
  status: FirstDropStatus;
  bonusG: number;
  /** Which wallet got (or gets) it, when it's one of theirs. */
  wallet?: string;
  tx?: string;
}

export interface DropLite { id: string; dropper: string; createdAt: number }

export interface FirstDropDeps {
  isVerified(address: string): Promise<boolean>;
  /** Strict: throws when the chain can't be read (never key a bonus to the wrong person). */
  resolveRoot(address: string): Promise<string>;
  /** Every drop this person made, across the wallets we can link to them. */
  dropsOf(wallet: string, root: string): Promise<DropLite[]>;
  /** A just-made drop the indexer may not have yet, read from the chain. */
  readDrop?(dropId: string): Promise<{ dropper: string } | null>;
  now?(): number;
}

export type FirstDropDecision =
  | { kind: "unverified" }
  | { kind: "offer" }
  | { kind: "done" }
  | { kind: "earn"; drop: DropLite };

/** Pure: given the facts, what does this person get? */
export function decideFirstDrop(f: { verified: boolean; drops: DropLite[]; since?: number }): FirstDropDecision {
  if (!f.verified) return { kind: "unverified" };
  if (!f.drops.length) return { kind: "offer" };
  const first = [...f.drops].sort((a, b) => a.createdAt - b.createdAt || Number(BigInt(a.id) - BigInt(b.id)))[0];
  if (first.createdAt < (f.since ?? FIRST_DROP_SINCE)) return { kind: "done" };
  return { kind: "earn", drop: first };
}

function view(rec: FirstDropRecord, wallet: string): FirstDropView {
  const mine = rec.wallet.toLowerCase() === wallet.toLowerCase();
  return { status: rec.status, bonusG: FIRST_DROP_BONUS_G, wallet: rec.wallet, ...(mine && rec.tx ? { tx: rec.tx } : {}) };
}

const ADDR = /^0x[0-9a-f]{40}$/;

/**
 * Where this wallet stands, registering the bonus the moment their first drop
 * is seen. Safe to call as often as we like: registration is SET NX per person,
 * so the GET on page load doubles as a self-heal when the post-drop call was
 * missed (tab closed, offline).
 *
 * `dropId`: a drop the caller just made, so a fresh drop counts before the
 * indexer has caught up. Ignored unless the chain says this wallet made it.
 */
export async function firstDropState(redis: Redis, wallet: string, deps: FirstDropDeps, dropId?: string): Promise<FirstDropView> {
  const w = wallet.toLowerCase();
  if (!ADDR.test(w)) return { status: "unverified", bonusG: FIRST_DROP_BONUS_G };
  const now = deps.now?.() ?? Math.floor(Date.now() / 1000);

  if (!(await deps.isVerified(w))) return { status: "unverified", bonusG: FIRST_DROP_BONUS_G };
  const root = (await deps.resolveRoot(w)).toLowerCase();

  const existing = await redis.get<FirstDropRecord>(keys.firstDrop(root));
  if (existing) return view(existing, w);

  const drops = [...(await deps.dropsOf(w, root))];
  if (dropId && /^\d+$/.test(dropId) && !drops.some((d) => d.id === dropId) && deps.readDrop) {
    const onChain = await deps.readDrop(dropId).catch(() => null);
    if (onChain && onChain.dropper.toLowerCase() === w) drops.push({ id: dropId, dropper: w, createdAt: now });
  }

  const d = decideFirstDrop({ verified: true, drops });
  if (d.kind === "offer") return { status: "offer", bonusG: FIRST_DROP_BONUS_G };
  if (d.kind !== "earn") return { status: "done", bonusG: FIRST_DROP_BONUS_G };

  // The bonus goes to whoever made the drop. Reached from another wallet of
  // theirs, it still registers (to the dropping wallet), and reads as theirs.
  const rec: FirstDropRecord = { root, wallet: d.drop.dropper.toLowerCase(), dropId: d.drop.id, at: now, status: "owed" };
  const won = await redis.set(keys.firstDrop(root), JSON.stringify(rec), { nx: true });
  if (won !== "OK") {
    const raced = await redis.get<FirstDropRecord>(keys.firstDrop(root));
    return raced ? view(raced, w) : { status: "done", bonusG: FIRST_DROP_BONUS_G };
  }
  await redis.zadd(keys.firstDropOwed(), { nx: true }, { score: now, member: root });
  return view(rec, w);
}

// ── Paying ───────────────────────────────────────────────────────────────────
// The send loop itself is shared with the invite bonus (lib/bonusQueue).

export type { BonusSender };
export type FirstDropPayoutResult = BonusPayoutResult;

export const FIRST_DROP_QUEUE: BonusQueue = {
  owedKey: keys.firstDropOwed(),
  recordKey: keys.firstDrop,
  amountG: FIRST_DROP_BONUS_G,
  paidGKey: keys.firstDropPaidG(),
};

/** Pay every queued bonus the wallet can cover, oldest first. */
export function runFirstDropPayout(redis: Redis, sender: BonusSender, lockKey: string): Promise<FirstDropPayoutResult> {
  return runBonusQueue(redis, sender, lockKey, FIRST_DROP_QUEUE);
}
