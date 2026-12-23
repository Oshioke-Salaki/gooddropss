// Sending a returned withdrawal to the bank again.
//
// When a bank can't be paid, GoodCash's payout partner sends the money back to
// the player's wallet as dollars (USDT), not G$. GoodCash can make a new payout
// order for that same money; the player then pays it with one plain transfer.
//
// Shared by the browser and the server. No secrets in here. What the player
// reads never mentions USDT: to them it's their withdrawal, unfinished.

import { isAddress, parseAbi, type Address } from "viem";

/** USDT on Celo (6 decimals). Fixed here on purpose: never taken from the API. */
export const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e" as const;
export const USDT_ABI = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

/** Opens the "Finish your withdrawal" sheet from anywhere. */
export const FINISH_EVENT = "gd:finishWithdrawal";

/** A withdrawal that came back and can be finished, or is being finished now. */
export interface ReturnedView {
  /** The first order's id. It stays the same however many times it's sent again. */
  id: string;
  /** "waiting": the player can send it. "moving": already on its way to the bank. */
  state: "waiting" | "moving";
  /** About what the bank gets today; exact once the order is made. */
  naira: number;
  /** The most that may leave the wallet for this, in millionths of a dollar. */
  maxMicro: string;
  bankName: string;
  accountLast4: string;
  accountName: string;
}

/** The one payment that finishes it. */
export interface ResendOrder {
  id: string;
  payTo: string;
  amountMicro: string;
  naira: number;
  validUntil: string;
  bankName: string;
  accountLast4: string;
  accountName: string;
}

export type ResendStatus = "ready" | "processing" | "paid" | "refunded" | "expired";

/** The payout partner's status in our words. `seen`: the payment is on the blockchain. */
export function resendStatus(partner: string | null | undefined, seen: boolean): ResendStatus {
  const s = (partner ?? "").toLowerCase();
  if (["fulfilled", "validated", "settling", "settled"].includes(s)) return "paid";
  if (s === "refunded" || s === "refunding") return "refunded";
  if (s === "expired" || s === "cancelled" || s === "error") return seen ? "processing" : "expired";
  if (s === "" || s === "initiated") return seen ? "processing" : "ready";
  return "processing"; // deposited, pending, fulfilling, or a name we don't know: never offer to pay again
}

const MIN_LEFT_MS = 2 * 60_000;

/** The check before any wallet signs (run on the server and again in the app). Null when it's fine. */
export function resendProblem(o: Pick<ResendOrder, "payTo" | "amountMicro" | "validUntil">, wallet: string, maxMicro: bigint, now = Date.now()): string | null {
  if (!isAddress(o.payTo, { strict: false }) || /^0x0{40}$/i.test(o.payTo)) return "bad_pay_to";
  const to = o.payTo.toLowerCase();
  if (to === wallet.toLowerCase() || to === USDT.toLowerCase()) return "bad_pay_to";
  if (!/^\d{1,15}$/.test(o.amountMicro)) return "bad_amount";
  const amount = BigInt(o.amountMicro);
  if (amount <= 0n) return "bad_amount";
  if (amount > maxMicro) return "too_much";
  const until = Date.parse(o.validUntil);
  if (!Number.isFinite(until) || until - now < MIN_LEFT_MS) return "expired";
  return null;
}

/** The exact call the wallet sends. */
export const resendCall = (o: Pick<ResendOrder, "payTo" | "amountMicro">) => ({
  address: USDT as Address, abi: USDT_ABI, functionName: "transfer" as const,
  args: [o.payTo as Address, BigInt(o.amountMicro)] as const,
});

/** The payout partner keeps up to two cents of a dollar per order. */
const PARTNER_FEE_MICRO = 20_000;

/** Whole naira the bank should get for this much, after fees. Rounded down. */
export function estimateNaira(micro: bigint, nairaPerDollar: number, feePercent: number): number {
  const dollars = Math.max(0, Number(micro) - PARTNER_FEE_MICRO) / 1e6 / (1 + feePercent / 100);
  const n = Math.floor(dollars * nairaPerDollar);
  return Number.isFinite(n) ? n : 0;
}

/** Did the amount drop enough since they saw it that they should see the new one before sending? */
export const droppedTooMuch = (shown: number, exact: number) => shown > 0 && exact < shown * 0.98;

export const microFrom = (dollars: unknown): bigint => {
  const m = typeof dollars === "string" ? /^(\d{1,9})(?:\.(\d{1,6}))?\d*$/.exec(dollars) : null;
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0")) : 0n;
};
