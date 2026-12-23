// Finishes what was started: confirms sent transactions, swaps the reserved cost
// for the real one, and unsticks the queue if a transaction got lost.
//
// The gas wallet's transactions run strictly in nonce order, so one that never
// arrives would hold up every one behind it. Every transaction is on record
// before it's sent, so the fix is always at hand: send the same bytes again, or
// the same action at a better price, or, once it's too old to be wanted, an
// empty transaction in its place.

import { decodeEventLog, parseTransaction, type Hex, type PrivateKeyAccount, type TransactionReceipt } from "viem";
import { ENTRY_POINT, ENTRY_POINT_ABI, type SignedAuth } from "@/lib/gas/op";
import { keys } from "@/lib/redis";
import { sponsorDay } from "@/lib/sponsorLimits";
import { GWEI, broadcast, costOf, feesFor, receiptOf, sign, walletState, type Fees } from "./chain";
import { LIMITS, toMicro } from "./config";
import { fill, nextNonce, replace, settle, waiting, type Db, type Result, type Waiting } from "./store";

/** Leave a new transaction alone this long: Celo makes a block a second. */
export const HEAL_AFTER_MS = 12_000;
/** After this the player has moved on (and a claim's proof is long dead): don't run it late. */
const TOO_OLD_MS = 5 * 60_000;
/** Its nonce is used but no node knows any version of it. Give the nodes this long before writing it off. */
const GONE_MS = 10 * 60_000;
const FOLLOW_MS = 25_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Did the player's action inside this transaction work? */
export function resultOf(receipt: TransactionReceipt, w: Pick<Waiting, "id" | "empty" | "void">): Result {
  if (w.empty && receipt.to?.toLowerCase() !== ENTRY_POINT.toLowerCase()) return "empty";
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== ENTRY_POINT.toLowerCase()) continue;
    try {
      const e = decodeEventLog({ abi: ENTRY_POINT_ABI, data: log.data, topics: log.topics });
      if (e.eventName === "UserOperationEvent" && (!w.id || e.args.userOpHash === w.id)) return e.args.success ? "ok" : "failed";
    } catch { /* another EntryPoint event */ }
  }
  return "failed";
}

/** Wait for our own transaction, then write down what it cost. Heals the queue if it's late. */
export async function follow(d: Db, account: PrivateKeyAccount, nonce: number, tx: Hex): Promise<void> {
  const until = Date.now() + FOLLOW_MS;
  let healAt = Date.now() + HEAL_AFTER_MS + 500;
  while (Date.now() < until) {
    await sleep(1_500);
    try {
      const r = await receiptOf(tx);
      if (r) {
        const w = (await waiting(d, account.address)).find((x) => x.nonce === nonce);
        if (w) await settle(d, account.address, sponsorDay(), nonce, toMicro(costOf(r)), resultOf(r, w), r.transactionHash);
        return;
      }
      if (Date.now() > healAt) { healAt = Date.now() + 8_000; await heal(d, account); }
    } catch (e) { console.warn("[gas] follow", e instanceof Error ? e.message.split("\n")[0] : e); }
  }
}

/**
 * Someone asked about a request that's already on record: make sure it's really
 * out there. The server that recorded it may have died before broadcasting.
 */
export async function finish(d: Db, account: PrivateKeyAccount, id: Hex): Promise<void> {
  try {
    const w = (await waiting(d, account.address)).find((x) => x.id === id);
    if (!w?.tx || !w.raw) return;
    if ((await d.set(keys.gwHeal(id), "1", { nx: true, ex: 15 })) === null) return; // another copy is on it
    // Too late to be wanted: close it off instead of running it now.
    if (w.empty || Date.now() - w.at > TOO_OLD_MS) return await healTwice(d, account);
    if (!(await receiptOf(w.tx))) await broadcast(w.raw);
    await follow(d, account, w.nonce, w.tx);
  } catch (e) { console.warn("[gas] finish", e instanceof Error ? e.message.split("\n")[0] : e); }
}

/** Once to send what's missing, and once more to write down that it landed. */
export async function healTwice(d: Db, account: PrivateKeyAccount): Promise<void> {
  await heal(d, account);
  await sleep(3_000);
  await heal(d, account);
}

/** Put the queue right. One at a time; safe to call whenever. Never throws. */
export async function heal(d: Db, account: PrivateKeyAccount): Promise<void> {
  const lock = keys.gwHeal(account.address);
  try {
    if ((await d.set(lock, "1", { nx: true, ex: 20 })) === null) return;
  } catch { return; }
  try { await healQueue(d, account); }
  catch (e) { console.warn("[gas] heal", e instanceof Error ? e.message.split("\n")[0] : e); }
  finally { await d.del(lock).catch(() => {}); }
}

async function healQueue(d: Db, account: PrivateKeyAccount): Promise<void> {
  const [next, first] = await Promise.all([nextNonce(d, account.address), waiting(d, account.address)]);
  if (!first.length && !next) return;
  const { nonce: mined, baseFee } = await walletState(account.address);

  // Already on chain: settle up.
  for (const w of first.filter((x) => x.nonce < mined)) {
    let receipt: TransactionReceipt | null = null;
    for (const tx of w.all) if (!receipt) receipt = await receiptOf(tx);
    if (receipt) await settle(d, account.address, sponsorDay(), w.nonce, toMicro(costOf(receipt)), resultOf(receipt, w), receipt.transactionHash);
    else if (Date.now() - w.at > GONE_MS) await settle(d, account.address, sponsorDay(), w.nonce, 0, "lost"); // used up by something we didn't send
  }

  // Handed out but forgotten: fill the hole.
  const known = new Set(first.map((w) => w.nonce));
  let holes = 0;
  for (let n = mined; n < next && holes < 20; n++) if (!known.has(n)) { holes++; await fill(d, account.address, n); }
  const queue = (holes ? await waiting(d, account.address) : first).filter((w) => w.nonce >= mined);

  const dear = baseFee > BigInt(LIMITS.maxBaseFeeGwei) * GWEI;
  for (const w of queue) {
    const age = Date.now() - w.at;
    if (!w.void && age < HEAL_AFTER_MS) continue;
    const tooOld = !w.empty && !w.void && age > TOO_OLD_MS;
    // Too dear to push, so it keeps its place. But one that's too old is still
    // closed off (cheap, 21,000 gas): it mustn't run by surprise when prices fall.
    if (dear && !tooOld) continue;
    const old = w.raw ? parseTransaction(w.raw) : null;
    const fees = better(feesFor(baseFee), old as Partial<Fees> | null);

    if ((w.void && !w.tx) || tooOld) {
      const s = await sign(account, w.nonce, fees, { to: account.address, gas: 21_000n });
      if ((await replace(d, account.address, w.nonce, w.tx ?? "", s.tx, s.raw, true)).s === "ok") await broadcast(s.raw);
    } else if (old && (old.maxFeePerGas ?? 0n) < (baseFee * 11n) / 10n) {
      const s = await sign(account, w.nonce, fees, {
        to: old.to!, data: old.data, gas: old.gas!, auth: old.type === "eip7702" ? (old.authorizationList?.[0] as SignedAuth | undefined) : undefined,
      });
      if ((await replace(d, account.address, w.nonce, w.tx!, s.tx, s.raw, !!w.empty)).s === "ok") await broadcast(s.raw);
    } else if (w.raw) {
      await broadcast(w.raw);
    }
  }
}

/** Fees a node accepts as a replacement: at least a quarter more than before. */
function better(now: Fees, old: Partial<Fees> | null): Fees {
  const max = (a: bigint, b: bigint) => (a > b ? a : b);
  if (!old?.maxFeePerGas) return now;
  return {
    maxFeePerGas: max(now.maxFeePerGas, (old.maxFeePerGas * 5n) / 4n),
    maxPriorityFeePerGas: max(now.maxPriorityFeePerGas, ((old.maxPriorityFeePerGas ?? 0n) * 5n) / 4n),
  };
}
