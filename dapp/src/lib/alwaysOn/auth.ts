// Checks a sponsor's signature on an always-on action. Same rules as event
// signatures (lib/eventAuth): bound to action, campaign, exact content and
// time; good for 10 minutes and only once; works for smart-contract wallets.
//
// Server only.

import { keccak256, toBytes, type Hex } from "viem";
import { publicClient } from "@/lib/publicClient";
import { aonMessage, type AonAction } from "@/lib/alwaysOn/config";
import { aonKeys, type Kv } from "@/lib/alwaysOn/store";

export const SIG_WINDOW_MS = 10 * 60_000;
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

type Verify = (a: { address: Hex; message: string; signature: Hex }) => Promise<boolean>;

export async function verifyAonSignature(
  kv: Kv,
  args: { address: unknown; signature: unknown; timestamp: unknown; action: AonAction; campaignId: string; digest: string },
  verify: Verify = (a) => publicClient.verifyMessage(a),
  nowMs = Date.now(),
): Promise<string | null> {
  const { address, signature, timestamp } = args;
  if (typeof address !== "string" || !ADDR_RE.test(address)) return "Sign in first.";
  if (typeof signature !== "string" || !signature.startsWith("0x")) return "Couldn't confirm it's you. Please try again.";
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return "Missing timestamp.";
  if (Math.abs(nowMs - timestamp) > SIG_WINDOW_MS) return "That took too long. Please try again.";
  let ok = false;
  try {
    ok = await verify({ address: address as Hex, message: aonMessage(args.action, args.campaignId, timestamp, args.digest), signature: signature as Hex });
  } catch { ok = false; }
  if (!ok) return "Couldn't confirm it's you. Please try again.";
  const used = await kv.set(aonKeys.sigUsed(keccak256(toBytes(signature)).slice(2, 34)), "1", { nx: true, ex: Math.ceil((SIG_WINDOW_MS * 2) / 1000) });
  if (used === null) return "That request was already submitted.";
  return null;
}
