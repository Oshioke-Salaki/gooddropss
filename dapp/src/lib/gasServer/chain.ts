// The gas server's view of Celo: reads, trial runs and broadcasting.
//
// Free public nodes, one at a time: the second is only asked when the first
// doesn't answer. Publicnode reads first because it's under a second behind the
// chain; forno was 2 to 11 seconds behind (measured 23 Dec 2026), long enough to
// pay for a claim someone else had already won. Both run the same chain, and a signed transaction is the same
// transaction wherever it's sent, so using both can't send anything twice.

import {
  BaseError, createPublicClient, fallback, http, isHex, keccak256, parseAbi, size,
  type Address, type Hex, type PrivateKeyAccount, type TransactionReceipt,
} from "viem";
import { celo } from "viem/chains";
import {
  CELO_CHAIN_ID, DELEGATED_CODE, ENTRY_POINT, ENTRY_POINT_ABI, NONCE_KEY, handleOpsData, type SignedAuth, type SignedOp,
} from "@/lib/gas/op";

const URLS = ["https://celo-rpc.publicnode.com", "https://forno.celo.org"];
const transport = (url: string, retryCount: number) => http(url, { timeout: 8_000, retryCount, retryDelay: 200, batch: { wait: 4 } });

/** Reads: concurrent ones travel together; the backup only answers when the first can't. */
const client = createPublicClient({ chain: celo, transport: fallback(URLS.map((u) => transport(u, 0)), { rank: false, retryCount: 1 }) });
/** Broadcasting: each node on its own, never retried blindly. */
const nodes = URLS.map((u) => createPublicClient({ chain: celo, transport: http(u, { timeout: 5_000, retryCount: 0 }) }));

export const GWEI = 1_000_000_000n;
const TIP = 2_500_000_000n; // Celo's going rate, 2.5 gwei
const IDENTITY: Address = "0xC361A6E67822a0EDc17D899227dd9FC50BD62F42";
const IDENTITY_ABI = parseAbi(["function getWhitelistedRoot(address user) view returns (address)"]);

export type Fees = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
/** Double today's base fee, so a normal rise never leaves a transaction stuck. */
export const feesFor = (baseFee: bigint): Fees => ({ maxFeePerGas: baseFee * 2n + TIP, maxPriorityFeePerGas: TIP });

export type View = {
  baseFee: bigint;
  /** The gas wallet. */
  balance: bigint; walletNonce: number;
  /** The player's wallet. */
  account: "ready" | "new" | "other"; txCount: number; opNonce: bigint;
  /** Their GoodDollar identity, or null if they're not verified. */
  root: string | null;
};

/** Everything we need to know about the wallet and the player, in one round trip. */
export async function look(wallet: Address, sender: Address): Promise<View> {
  const [block, balance, walletNonce, code, txCount, opNonce, root] = await Promise.all([
    client.getBlock({ blockTag: "latest" }),
    client.getBalance({ address: wallet }),
    client.getTransactionCount({ address: wallet, blockTag: "latest" }),
    client.getCode({ address: sender }),
    client.getTransactionCount({ address: sender, blockTag: "latest" }),
    readOpNonce(sender),
    client.readContract({ address: IDENTITY, abi: IDENTITY_ABI, functionName: "getWhitelistedRoot", args: [sender] }),
  ]);
  if (!block.baseFeePerGas) throw new Error("no base fee");
  return {
    baseFee: block.baseFeePerGas, balance, walletNonce, txCount, opNonce,
    account: !code || code === "0x" ? "new" : code.toLowerCase() === DELEGATED_CODE ? "ready" : "other",
    root: /^0x0{40}$/.test(root) ? null : root.toLowerCase(),
  };
}

export const readOpNonce = (sender: Address): Promise<bigint> =>
  client.readContract({ address: ENTRY_POINT, abi: ENTRY_POINT_ABI, functionName: "getNonce", args: [sender, NONCE_KEY] });

export async function walletState(wallet: Address): Promise<{ balance: bigint; nonce: number; baseFee: bigint }> {
  const [block, balance, nonce] = await Promise.all([
    client.getBlock({ blockTag: "latest" }), client.getBalance({ address: wallet }), client.getTransactionCount({ address: wallet, blockTag: "latest" }),
  ]);
  return { balance, nonce, baseFee: block.baseFeePerGas ?? 0n };
}

// ── Gas and trial runs ───────────────────────────────────────────────────────
/** What just carrying this data costs: the higher of the two rates in EIP-7623. */
const dataGas = (data: Hex) => 21_000n + 40n * BigInt(size(data));

/**
 * The transaction's gas limit. The EntryPoint (v0.7, innerHandleOp) insists on
 * having the call's full allowance plus 10,000 in hand when it starts, or the
 * whole thing fails (AA95). Each nested call may only pass on 63/64 of what's
 * left, and there are two on the way in. Unused gas isn't charged.
 */
export function gasLimit(op: SignedOp, data: Hex, joining: boolean): bigint {
  const inner = ((op.callGas + 10_000n) * 64n * 64n) / (63n * 63n);
  return dataGas(data) + op.verificationGas + inner + 80_000n + (joining ? 25_000n : 0n);
}

/** Dig out what the chain said when a call failed, or null if it never answered. */
export function revertData(e: unknown): Hex | null {
  if (!(e instanceof BaseError)) return null;
  let found: Hex | null = null;
  let reverted = false;
  e.walk((x) => {
    const y = x as { data?: unknown; code?: number; message?: string };
    const data = typeof y.data === "object" && y.data !== null ? (y.data as { data?: unknown }).data : y.data;
    if (typeof data === "string" && isHex(data) && data !== "0x") found = data;
    if (y.code === 3 || /execution reverted|out of gas|invalid opcode/i.test(y.message ?? "")) reverted = true;
    return false;
  });
  return found ?? (reverted ? "0x" : null);
}

const overrideFor = (sender: Address, joining: boolean) => (joining ? [{ address: sender, code: DELEGATED_CODE }] : undefined);

/**
 * Would the player's action work right now, within the gas they signed for? The
 * EntryPoint hides a failed action inside a successful transaction that we'd
 * still pay for, so it's tried on its own first. Null means it works.
 */
export async function tryCalls(op: SignedOp, joining: boolean): Promise<Hex | null> {
  try {
    await client.call({
      account: ENTRY_POINT, to: op.sender, data: op.callData, gas: op.callGas + dataGas(op.callData),
      stateOverride: overrideFor(op.sender, joining),
    });
    return null;
  } catch (e) {
    const data = revertData(e);
    if (data === null) throw e;
    return data;
  }
}

/** Would the EntryPoint accept the whole request? Null means yes; otherwise its answer. */
export async function tryOp(op: SignedOp, wallet: Address, joining: boolean): Promise<Hex | null> {
  const data = handleOpsData(op, wallet);
  try {
    await client.call({ account: wallet, to: ENTRY_POINT, data, gas: gasLimit(op, data, joining), stateOverride: overrideFor(op.sender, joining) });
    return null;
  } catch (e) {
    const d = revertData(e);
    if (d === null) throw e;
    return d;
  }
}

// ── Signing ──────────────────────────────────────────────────────────────────
export type Signed = { tx: Hex; raw: Hex };
type Body = { to: Address; data?: Hex; gas: bigint; auth?: SignedAuth };

export async function sign(account: PrivateKeyAccount, nonce: number, fees: Fees, body: Body): Promise<Signed> {
  const base = { chainId: CELO_CHAIN_ID, nonce, to: body.to, value: 0n, data: body.data ?? "0x", gas: body.gas, ...fees } as const;
  const raw = await account.signTransaction(body.auth
    ? { ...base, type: "eip7702", authorizationList: [body.auth] }
    : { ...base, type: "eip1559" });
  return { raw, tx: keccak256(raw) };
}

// ── Broadcasting ─────────────────────────────────────────────────────────────
/** sent: a node has it. refused: no node took it, and it can't run. unknown: it may be out there. */
export type Outcome = { is: "sent" } | { is: "refused"; why: string } | { is: "unknown"; why: string };

// Answers that mean a node looked at the transaction and turned it away, from
// go-ethereum's core/error.go and core/txpool (which Celo's node is built on).
const REFUSED = new RegExp([
  "insufficient funds", "intrinsic gas", "floor data gas", "gas limit reached", "exceeds block gas limit", "per-transaction gas limit",
  "gas limit too high", "max fee per gas less than", "max priority fee", "gas price below minimum", "transaction underpriced", "tx fee .*exceeds",
  "oversized data", "invalid sender", "invalid signature", "invalid chain", "account limit exceeded", "already reserved", "in-flight transaction limit",
  "txpool is full", "not supported",
].join("|"), "i");
const KNOWN = /already known|already imported|known transaction/i;

export function readBroadcastError(message: string): Outcome {
  if (KNOWN.test(message)) return { is: "sent" };
  // "replacement transaction underpriced" means the node holds another
  // transaction for this nonce, maybe another version of ours: not a refusal.
  // "nonce too low" most often means ours is already mined.
  if (/replac|nonce/i.test(message)) return { is: "unknown", why: message.slice(0, 160) };
  return { is: REFUSED.test(message) ? "refused" : "unknown", why: message.slice(0, 160) };
}

const said = (e: unknown): string => {
  if (!(e instanceof BaseError)) return e instanceof Error ? e.message : String(e);
  const inner = e.walk() as { message?: string; details?: string } | null;
  return [e.details, inner?.details, inner?.message, e.shortMessage].filter(Boolean).join(" · ");
};

/** Give the transaction to a node, or to the backup if the first won't take it. */
export async function broadcast(raw: Hex): Promise<Outcome> {
  const no: Exclude<Outcome, { is: "sent" }>[] = [];
  for (const node of nodes) {
    try {
      await node.request({ method: "eth_sendRawTransaction", params: [raw] });
      return { is: "sent" };
    } catch (e) {
      const o = readBroadcastError(said(e));
      if (o.is === "sent") return o;
      no.push(o);
    }
  }
  // Only "refused" if every node looked at it and said no.
  return no.find((o) => o.is === "unknown") ?? no[0];
}

// ── What happened ────────────────────────────────────────────────────────────
/** The receipt, or null if there isn't one yet. Throws only when no node answers. */
export async function receiptOf(tx: Hex): Promise<TransactionReceipt | null> {
  try { return await client.getTransactionReceipt({ hash: tx }); }
  catch (e) {
    if (e instanceof BaseError && e.name === "TransactionReceiptNotFoundError") return null;
    throw e;
  }
}

export const costOf = (r: TransactionReceipt): bigint => r.gasUsed * r.effectiveGasPrice;
