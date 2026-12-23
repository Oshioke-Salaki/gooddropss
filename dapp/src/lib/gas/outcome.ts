// Reading how a sponsored action ended. A transaction can succeed while the
// player's action inside it failed, so the EntryPoint's own events are what count.

import { decodeErrorResult, decodeEventLog, type Abi, type Hex, type TransactionReceipt } from "viem";
import { ERC20_ABI, GOOD_DROPS_ABI } from "@/lib/contracts";
import { ENTRY_POINT, ENTRY_POINT_ABI } from "./entryPoint";

/** Errors the user's call can revert with, for readable messages. */
const REVERT_ABI = [...GOOD_DROPS_ABI, ...ERC20_ABI].filter((x) => x.type === "error") as Abi;

/** Thrown when the user's call itself reverted; never retried another way. */
export class CallRevertedError extends Error {
  constructor(public readonly revert: { name: string; reason?: string } | null) {
    // "error: Name()" is what friendlyClaimError reads first.
    super(
      revert?.reason ? `Execution reverted: ${revert.reason}`
      : revert ? `Execution reverted with error: ${revert.name}()`
      : "Execution reverted.",
    );
    this.name = "CallRevertedError";
  }
}

export function decodeRevert(data: Hex | undefined): { name: string; reason?: string } | null {
  if (!data || data === "0x") return null;
  try {
    const d = decodeErrorResult({ abi: REVERT_ABI, data });
    // Plain require("...") strings decode as Error(string).
    if (d.errorName === "Error" && typeof d.args?.[0] === "string") return { name: "Error", reason: d.args[0] };
    return { name: d.errorName };
  } catch { return null; }
}

/** The user op for `sender` in this receipt, if any. */
export function userOpIn(receipt: Pick<TransactionReceipt, "logs">, sender: string) {
  let event: { success: boolean; userOpHash: Hex } | null = null;
  let revert: Hex | undefined;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== ENTRY_POINT.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: ENTRY_POINT_ABI, data: log.data, topics: log.topics });
      if (d.args.sender.toLowerCase() !== sender) continue;
      if (d.eventName === "UserOperationEvent") event = { success: d.args.success, userOpHash: d.args.userOpHash };
      else revert = d.args.revertReason;
    } catch { /* another EntryPoint event */ }
  }
  return event ? { ...event, revert } : null;
}
