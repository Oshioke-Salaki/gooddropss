// The "money waiting for you" prompt: drops someone hid that ran out before
// anyone found them. The G$ sits in the contract until the person who hid them
// takes it back, and most people never open My Drops to do that. Pure helpers
// here (tested); the server route and the prompt use them.

import { DROP_STATUS, type Drop } from "@/types";

/** Below this the prompt stays quiet (My Drops still lists them). */
export const PROMPT_MIN_WEI = 50n * 10n ** 18n;

/**
 * Drops per transaction. The contract's batch take-back is all or nothing and
 * costs roughly 10k gas a drop, so 40 keeps each send small and quick.
 */
export const RECLAIM_BATCH = 40;

/** Most drops one prompt handles; anyone above this can run it again. */
export const RECLAIM_MAX = 400;

/**
 * Block time can trail the phone's clock a little, and the contract refuses a
 * drop that hasn't expired yet. Only count drops that ran out a minute ago.
 */
export const EXPIRY_MARGIN_S = 60;

/** "Not now" quiets it for this long, per wallet. */
export const SNOOZE_MS = 3 * 86_400_000;

export interface Waiting {
  ids: bigint[];
  totalWei: bigint;
  /** Amount per drop, so progress can say how much came back. */
  amounts: Map<string, bigint>;
}

/** This wallet's own drops that ran out unfound. Only the hider can take them back. */
export function waitingDrops(drops: Drop[], address: string, nowSec: number): Waiting {
  const me = address.toLowerCase();
  const seen = new Set<string>();
  const ids: bigint[] = [];
  const amounts = new Map<string, bigint>();
  let totalWei = 0n;
  for (const d of drops) {
    const key = d.id.toString();
    if (seen.has(key)) continue;
    if (d.dropper.toLowerCase() !== me) continue;
    if (d.status !== DROP_STATUS.Active) continue;
    if (d.expiry > nowSec - EXPIRY_MARGIN_S) continue;
    if (d.amount <= 0n) continue;
    seen.add(key);
    if (ids.length >= RECLAIM_MAX) continue;
    ids.push(d.id);
    amounts.set(key, d.amount);
    totalWei += d.amount;
  }
  ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { ids, totalWei, amounts };
}

export function batches<T>(list: T[], size = RECLAIM_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function shouldPrompt(totalWei: bigint): boolean {
  return totalWei >= PROMPT_MIN_WEI;
}

export function isSnoozed(savedAt: string | null, now: number): boolean {
  const t = Number(savedAt);
  return Number.isFinite(t) && t > 0 && now - t < SNOOZE_MS;
}
