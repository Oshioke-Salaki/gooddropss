// The one signed request a player's email wallet makes, and how it's packed for
// the chain. Shared by the browser (which signs it) and our gas server (which
// checks it and pays), so both always mean exactly the same bytes.
//
// It's an ERC-4337 EntryPoint v0.7 user operation in the format Alchemy already
// uses for our players (241 of 241 sampled on mainnet, Dec 2026): zero fees, no
// paymaster, nonce key 1, and a 65-byte personal signature behind 0xff00. With
// zero fees the account owes nothing; whoever sends the transaction pays.
//
// Because the nonce is part of what's signed, the chain runs one signed request
// at most once, and of two requests with the same nonce only one can ever run.

import {
  concatHex, decodeFunctionData, encodeFunctionData, hexToBigInt, isHex, numberToHex, parseAbi, size,
  type Address, type Hex,
} from "viem";
import { getUserOperationHash } from "viem/account-abstraction";

import { CELO_CHAIN_ID, ENTRY_POINT, ENTRY_POINT_ABI, NONCE_KEY } from "./entryPoint";
export * from "./entryPoint";

const ACCOUNT_ABI = parseAbi([
  "function execute(address target, uint256 value, bytes data)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
]);

export type Call = { target: Address; value: bigint; data: Hex };

/** What the account runs: one call, or several that all succeed or all fail. */
export function encodeCalls(calls: Call[]): Hex {
  if (calls.length === 1) {
    return encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "execute", args: [calls[0].target, calls[0].value, calls[0].data] });
  }
  return encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "executeBatch", args: [calls] });
}

/** The calls inside, or null unless the data is exactly what encodeCalls writes (nothing hidden after it). */
export function decodeCalls(callData: Hex): Call[] | null {
  try {
    const d = decodeFunctionData({ abi: ACCOUNT_ABI, data: callData });
    const calls = d.functionName === "execute"
      ? [{ target: d.args[0], value: d.args[1], data: d.args[2] }]
      : d.args[0].map((c) => ({ target: c.target, value: c.value, data: c.data }));
    return encodeCalls(calls).toLowerCase() === callData.toLowerCase() ? calls : null;
  } catch { return null; }
}

/** An EIP-7702 authorization: "my wallet may run this account contract's code". */
export type SignedAuth = { address: Address; chainId: number; nonce: number; r: Hex; s: Hex; yParity: 0 | 1 };

/** A signed request. Everything not listed here is fixed, so it can't be tampered with. */
export type SignedOp = {
  sender: Address;
  nonce: bigint;
  callData: Hex;
  /** Gas the calls may use. */
  callGas: bigint;
  /** Gas checking the signature may use. */
  verificationGas: bigint;
  signature: Hex;
};

/** The hash the owner signs. It covers the chain and the EntryPoint too. */
export function opHash(op: Omit<SignedOp, "signature">): Hex {
  return getUserOperationHash({
    chainId: CELO_CHAIN_ID, entryPointAddress: ENTRY_POINT, entryPointVersion: "0.7",
    userOperation: {
      sender: op.sender, nonce: op.nonce, callData: op.callData, callGasLimit: op.callGas,
      verificationGasLimit: op.verificationGas, preVerificationGas: 0n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, signature: "0x",
    },
  });
}

/** The full EntryPoint call, rebuilt from the checked parts only. */
export function handleOpsData(op: SignedOp, beneficiary: Address): Hex {
  return encodeFunctionData({
    abi: ENTRY_POINT_ABI, functionName: "handleOps",
    args: [[{
      sender: op.sender, nonce: op.nonce, initCode: "0x", callData: op.callData,
      accountGasLimits: concatHex([numberToHex(op.verificationGas, { size: 16 }), numberToHex(op.callGas, { size: 16 })]),
      preVerificationGas: 0n, gasFees: numberToHex(0n, { size: 32 }), paymasterAndData: "0x", signature: op.signature,
    }], beneficiary],
  });
}

const SIG_PREFIX = "0xff00";
/** The account's format for a plain owner signature. */
export const wrapSignature = (sig: Hex): Hex => concatHex([SIG_PREFIX, sig]);
/** The 65-byte owner signature inside, or null for any other format. */
export function unwrapSignature(signature: Hex): Hex | null {
  return isHex(signature) && size(signature) === 67 && signature.toLowerCase().startsWith(SIG_PREFIX) ? `0x${signature.slice(6)}` : null;
}

export const isPlainNonce = (nonce: bigint) => nonce >> 64n === NONCE_KEY;

// ── On the wire ──────────────────────────────────────────────────────────────
export type WireOp = { sender: string; nonce: string; callData: string; callGas: string; verificationGas: string; signature: string };

export const toWire = (op: SignedOp): WireOp => ({
  sender: op.sender, nonce: numberToHex(op.nonce), callData: op.callData,
  callGas: numberToHex(op.callGas), verificationGas: numberToHex(op.verificationGas), signature: op.signature,
});

const hexStr = (v: unknown, maxLen: number): v is Hex => typeof v === "string" && v.length <= maxLen && /^0x[0-9a-fA-F]*$/.test(v);

/** Longest calldata we accept: a 20-drop batch with full messages fits well inside. */
export const MAX_CALLDATA_BYTES = 24_000;

/** Parse an untrusted request, or null if anything about its shape is off. */
export function fromWire(v: unknown): SignedOp | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!hexStr(o.sender, 42) || o.sender.length !== 42) return null;
  for (const k of ["nonce", "callGas", "verificationGas"]) if (!hexStr(o[k], 66) || (o[k] as string).length < 3) return null;
  if (!hexStr(o.callData, 2 + MAX_CALLDATA_BYTES * 2) || o.callData.length % 2 || !hexStr(o.signature, 2 + 67 * 2)) return null;
  return {
    sender: o.sender.toLowerCase() as Address, nonce: hexToBigInt(o.nonce as Hex), callData: o.callData.toLowerCase() as Hex,
    callGas: hexToBigInt(o.callGas as Hex), verificationGas: hexToBigInt(o.verificationGas as Hex), signature: o.signature.toLowerCase() as Hex,
  };
}

/** Parse an untrusted authorization: undefined when absent, null when malformed. */
export function authFromWire(v: unknown): SignedAuth | null | undefined {
  if (v === undefined || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const ok = typeof v === "object" && hexStr(o.address, 42) && (o.address as string).length === 42
    && Number.isSafeInteger(o.chainId) && Number.isSafeInteger(o.nonce) && (o.nonce as number) >= 0
    && hexStr(o.r, 66) && (o.r as string).length === 66 && hexStr(o.s, 66) && (o.s as string).length === 66
    && (o.yParity === 0 || o.yParity === 1);
  return ok ? { address: o.address as Address, chainId: o.chainId as number, nonce: o.nonce as number, r: o.r as Hex, s: o.s as Hex, yParity: o.yParity as 0 | 1 } : null;
}

// ── The server's answers ─────────────────────────────────────────────────────
// "sent" and "pending" leave room for the request to run. A refusal says this
// ask didn't send it. If an earlier ask of the same request went unanswered, that
// one may still be working, so the app must call the request off ("cancelled")
// before trying any other way.
export type Refusal =
  | "off"          // our gas server isn't on for this wallet
  | "bad_request"  // malformed, wrong signer, or not something we pay for
  | "unverified"   // not a GoodDollar-verified person
  | "paused"       // an admin paused this player: no G$ leaves through us
  | "limit"        // this person's free actions for today are used up
  | "busy"         // another action from this wallet is still going through
  | "stale"        // the wallet's nonce has moved on: sign again
  | "reverted"     // the action itself would fail (data says why)
  | "slow_down"    // too many requests from this connection
  | "cancelled"    // the app called this one off
  | "unavailable"; // our side: storage, network, budget, price or an empty wallet
export type GasAnswer =
  | { status: "sent"; hash: Hex }
  | { status: "pending" }
  /** final: the server also promises never to send this request, whichever copy of it arrives. */
  | { status: "refused"; code: Refusal; data?: Hex; final?: true };
