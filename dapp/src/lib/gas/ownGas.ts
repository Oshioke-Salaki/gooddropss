"use client";
// Sends an email wallet's action through our own gas server (api/gas/send).
//
// The one rule everything here serves: an action never runs twice. A signed
// request runs at most once on chain, so while there's any chance the first is
// still alive we only ever repeat that same request, never sign another. We move
// on to another way of sending only once the server has promised never to send
// this request: either its refusal says so (`final`), or it agreed to call it off.
// If neither can be established, the player is told it's still going through,
// and their next action settles this one first (finishPending).

import { BaseError, type Address, type Hex, type TransactionReceipt } from "viem";
import { publicClient } from "@/lib/publicClient";
import { reportClientError } from "@/lib/clientErrors";
import {
  DELEGATED_CODE, ENTRY_POINT, ENTRY_POINT_ABI, NONCE_KEY, encodeCalls, opHash, toWire,
  type Call, type GasAnswer, type Refusal, type SignedAuth, type SignedOp,
} from "./op";
import { CallRevertedError, decodeRevert, userOpIn } from "./outcome";
import { PENDING_MS, clearPending, loadPending, savePending, type Pending } from "./pending";
import { forgetOwnGas, pauseOwnGas } from "./switch";
import { BadSignatureError, type Signer } from "./wallet";

/** Nothing was sent and nothing will be: safe to try another way. */
export class NotSentError extends Error {
  constructor(public readonly why: Refusal | "sign" | "rpc" | "account" | "gas") {
    super(`not sent: ${why}`); this.name = "NotSentError";
  }
}
/** It may still run. Never try another way. */
export class StillGoingError extends Error {
  constructor(message = "This is taking longer than usual. Check your activity before trying again.") { super(message); this.name = "StillGoingError"; }
}
const LAST_ONE_BUSY = "Your last action is still going through. Give it a few seconds, then try again.";
const LAST_ONE_LANDED = "Your last action went through after all. Check your activity before trying again.";

const PATIENCE = {
  ask: 30_000,     // one request to our server
  askFor: 45_000,  // asking again and again; claim proofs live 90s
  land: 60_000,    // waiting for it on chain; normally 1 to 3 seconds
  settle: 20_000,  // the same, for an earlier action, with the player waiting to do another
  sign: 20_000,
};
/** The same action again this soon is a retry of one that seemed stuck; later, it's a new one. */
const RETRY_MS = 3 * 60_000;
const MAX_CALL_GAS = 3_500_000n;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const within = <T,>(p: PromiseLike<T>, ms: number): Promise<T> => new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error("timeout")), ms);
  p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); });
});

// ── One action at a time per wallet, across tabs where the browser can ───────
const chains = new Map<string, Promise<unknown>>();
async function oneAtATime<T>(sender: string, fn: () => Promise<T>): Promise<T> {
  const k = sender.toLowerCase();
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  // Don't wait forever on another tab the phone has put to sleep mid-action.
  const run = async (): Promise<T> => {
    if (!locks) return fn();
    let started = false;
    try {
      return (await locks.request(`gd:gas:${k}`, { signal: AbortSignal.timeout(30_000) }, () => { started = true; return fn(); })) as T;
    } catch (e) {
      if (started) throw e;
      throw new StillGoingError(LAST_ONE_BUSY);
    }
  };
  const p = (chains.get(k) ?? Promise.resolve()).then(run, run);
  chains.set(k, p.catch(() => {}));
  return p;
}

// ── Asking the server ────────────────────────────────────────────────────────
/** The server's answer, or null if we can't tell what happened. */
async function post(body: object): Promise<GasAnswer | null> {
  try {
    const r = await fetch("/api/gas/send", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(PATIENCE.ask),
    });
    const a = (await r.json()) as GasAnswer;
    if (a?.status === "sent" && /^0x[0-9a-f]{64}$/i.test(a.hash)) return a;
    if (a?.status === "pending" || (a?.status === "refused" && typeof a.code === "string")) return a;
  } catch { /* offline, timed out, or not our server's answer */ }
  return null;
}

type Final = Exclude<GasAnswer, { status: "pending" }>;

async function ask(op: SignedOp, auth: SignedAuth | undefined): Promise<Final | null> {
  const body = { op: toWire(op), auth };
  const until = Date.now() + PATIENCE.askFor;
  let refusal: Extract<GasAnswer, { status: "refused" }> | null = null;
  while (!refusal && Date.now() < until) {
    const a = await post(body);
    if (a?.status === "sent") return a;
    if (a?.status === "refused") {
      if (a.final || a.code === "cancelled" || a.code === "bad_request") return a;
      refusal = a; // another copy of this ask may still be at work: call it off first
    } else await sleep(1_500);
  }
  const off = await callOff(body);
  if (off?.status === "refused" && refusal) return refusal;
  return off;
}

/** Have the server promise never to send this. Null if it can't be reached. */
async function callOff(body: object): Promise<Final | null> {
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(1_500);
    const a = await post({ ...body, cancel: true });
    if (a?.status === "sent" || (a?.status === "refused" && a.code === "cancelled")) return a;
  }
  return null;
}

// ── Watching the chain ───────────────────────────────────────────────────────
/** The next nonce after the last action we saw land, for when a node is a block behind. */
const nextNonce = new Map<string, bigint>();
const landed = (op: { sender: string; nonce: bigint }) => {
  nextNonce.set(op.sender.toLowerCase(), op.nonce + 1n);
  clearPending(op.sender);
};

/** The most blocks the node searches at once, about 80 minutes: far longer than a request can stay alive. */
const SPAN = 4_900n;
const findOp = async (id: Hex, fromBlock: bigint): Promise<Hex | null> => {
  const head = await publicClient.getBlockNumber({ cacheTime: 0 });
  const logs = await publicClient.getLogs({
    address: ENTRY_POINT, event: ENTRY_POINT_ABI[2], args: { userOpHash: id }, fromBlock, toBlock: head - fromBlock > SPAN ? fromBlock + SPAN : "latest",
  });
  return logs.length ? logs[logs.length - 1].transactionHash : null;
};

async function receiptOf(hash: Hex): Promise<TransactionReceipt | null> {
  try { return await publicClient.getTransactionReceipt({ hash }); } catch { return null; }
}

/** The finished transaction, or null if it isn't there in time. The hash can change if the server had to raise its price. */
async function waitFor(id: Hex, hash: Hex | null, fromBlock: bigint, ms: number): Promise<TransactionReceipt | null> {
  const until = Date.now() + ms;
  for (let i = 1; ; i++) {
    const r = hash ? await receiptOf(hash) : null;
    if (r) return r;
    if (!hash || i % 4 === 0) {
      const found = await findOp(id, fromBlock).catch(() => null);
      if (found) hash = found;
    }
    if (Date.now() >= until) return null;
    await sleep(1_000);
  }
}

/** Turn a finished transaction into the app's answer. */
async function conclude(r: TransactionReceipt, op: SignedOp, id: Hex, fromBlock: bigint): Promise<Hex> {
  let done = userOpIn(r, op.sender.toLowerCase());
  if (r.status !== "success" || !done) {
    // Our transaction failed as a whole. Usually the action just never ran, but
    // anyone may hand a signed request to the EntryPoint, so look before saying so.
    const elsewhere = await findOp(id, fromBlock).catch(() => { throw new StillGoingError(); });
    const other = elsewhere && elsewhere !== r.transactionHash ? await receiptOf(elsewhere) : null;
    if (elsewhere && elsewhere !== r.transactionHash && !other) throw new StillGoingError(); // it ran; we just couldn't read how
    done = other ? userOpIn(other, op.sender.toLowerCase()) : null;
    if (!other || !done) {
      // Never paid another way straight after: the player's next try uses the
      // same nonce, which is what rules this request out for good.
      clearPending(op.sender);
      throw new CallRevertedError(null);
    }
    r = other;
  }
  landed(op);
  if (!done.success) throw new CallRevertedError(decodeRevert(done.revert));
  return r.transactionHash;
}

/**
 * Settle an earlier action whose end we never saw. Returns its hash if it worked
 * and this is a retry of it (so it isn't done twice), null if the way is clear.
 */
async function finishPending(sender: Address, callData: Hex): Promise<Hex | null> {
  const p = loadPending(sender);
  if (!p) return null;
  if (Date.now() - p.at > PENDING_MS) { clearPending(sender); return null; }
  const op = { sender, nonce: BigInt(p.op.nonce) };

  const settled = (r: TransactionReceipt): Hex | null => {
    const done = userOpIn(r, sender.toLowerCase());
    if (r.status !== "success" || !done) { clearPending(sender); return null; }
    landed(op);
    if (!done.success) return null;
    // Only a quick repeat counts as a retry. Paying the same shop the same amount
    // hours later is a new payment, and must never be answered with the old one.
    if (p.op.callData.toLowerCase() === callData.toLowerCase() && Date.now() - p.at < RETRY_MS) return r.transactionHash;
    // A record that's still here means the player never saw how it ended (the
    // page closed, or we told them it was slow). Say it once; the way is clear next time.
    throw new StillGoingError(LAST_ONE_LANDED);
  };

  const from = BigInt(p.fromBlock);
  let hash: Hex | null;
  try { hash = await findOp(p.id, from); } catch { throw new StillGoingError(LAST_ONE_BUSY); }
  if (!hash) {
    const off = await callOff({ op: p.op, auth: p.auth });
    if (off?.status === "refused") { clearPending(sender); return null; }
    hash = off?.status === "sent" ? off.hash : null;
  }
  const r = await waitFor(p.id, hash, from, PATIENCE.settle);
  if (!r) throw new StillGoingError(LAST_ONE_BUSY);
  return settled(r);
}

/** For sends that don't come through here: clear up an unfinished one first. */
export const settleFirst = (sender: Address, calls: Call[]) => oneAtATime(sender, () => finishPending(sender, encodeCalls(calls)));

// ── Preparing ────────────────────────────────────────────────────────────────
type Prepared = { nonce: bigint; joining: boolean; txCount: number; callGas: bigint; fromBlock: bigint };

async function prepare(sender: Address, callData: Hex, simulate: () => Promise<unknown>): Promise<Prepared> {
  let read;
  try {
    read = await Promise.all([
      publicClient.getBlockNumber(),
      publicClient.getCode({ address: sender }),
      publicClient.getTransactionCount({ address: sender }),
      publicClient.readContract({ address: ENTRY_POINT, abi: ENTRY_POINT_ABI, functionName: "getNonce", args: [sender, NONCE_KEY] }),
    ]);
  } catch { throw new NotSentError("rpc"); }
  const [block, code, txCount, chainNonce] = read;
  const seen = nextNonce.get(sender.toLowerCase());
  const joining = !seen && (!code || code === "0x");
  if (!joining && !seen && code!.toLowerCase() !== DELEGATED_CODE) throw new NotSentError("account");

  const estimate = () => publicClient.estimateGas({
    account: ENTRY_POINT, to: sender, data: callData, stateOverride: [{ address: sender, code: DELEGATED_CODE }],
  });
  let gas: bigint;
  try {
    // Again after a moment: the node may not have the step before this one yet.
    gas = await estimate().catch(async () => { await sleep(1_200); return estimate(); });
  } catch (e) {
    await simulate(); // throws the real reason if the action itself can't work
    const revert = e instanceof BaseError ? decodeRevert(dataIn(e)) : null;
    if (revert) throw new CallRevertedError(revert);
    throw new NotSentError("gas");
  }
  // A few gas of chance makes every request unique. Without it, repeating an
  // action that was called off would rebuild the very request the server
  // promised never to send. (Unused gas costs nothing.)
  const callGas = (gas * 13n) / 10n + 20_000n + BigInt(crypto.getRandomValues(new Uint16Array(1))[0]);
  if (callGas > MAX_CALL_GAS) throw new NotSentError("gas");
  return { nonce: seen && seen > chainNonce ? seen : chainNonce, joining, txCount, callGas, fromBlock: block };
}

function dataIn(e: BaseError): Hex | undefined {
  let found: Hex | undefined;
  e.walk((x) => { const d = (x as { data?: unknown }).data; if (typeof d === "string" && d.startsWith("0x")) found = d as Hex; return false; });
  return found;
}

// ── Sending ──────────────────────────────────────────────────────────────────
/**
 * Run these calls as one action, paid by our server. Resolves with the mined
 * transaction once the player's action worked. Throws NotSentError only when
 * it's certain nothing was sent.
 */
export function sendOwn(sender: Address, calls: Call[], signer: Signer, simulate: () => Promise<unknown>): Promise<Hex> {
  return oneAtATime(sender, async () => {
    const callData = encodeCalls(calls);
    const already = await finishPending(sender, callData);
    if (already) return already;
    try {
      for (let again = false; ; again = true) {
        const r = await once(sender, callData, signer, simulate);
        if (r !== "stale") return r;
        if (again) throw new NotSentError("stale");
        await sleep(1_000);
      }
    } catch (e) {
      if (e instanceof NotSentError) {
        if (e.why === "off") forgetOwnGas(sender);
        else if (["unavailable", "slow_down", "bad_request", "sign", "account"].includes(e.why)) {
          pauseOwnGas(e.why === "sign" || e.why === "bad_request" || e.why === "account" ? 60 * 60_000 : 2 * 60_000);
          reportClientError(new Error(`Own gas server: ${e.message}`), "gas");
        }
      }
      throw e;
    }
  });
}

async function once(sender: Address, callData: Hex, signer: Signer, simulate: () => Promise<unknown>): Promise<Hex | "stale"> {
  const p = await prepare(sender, callData, simulate);
  let op: SignedOp;
  let auth: SignedAuth | undefined;
  try {
    op = await within(signer.signOp({ sender, nonce: p.nonce, callData, callGas: p.callGas, verificationGas: 120_000n }), PATIENCE.sign);
    if (p.joining) auth = await within(signer.signAuth(sender, p.txCount), PATIENCE.sign);
  } catch (e) {
    if (e instanceof BadSignatureError) reportClientError(e, "gas");
    throw new NotSentError("sign");
  }

  const id = opHash(op);
  const pending: Pending = { id, op: toWire(op), auth, fromBlock: p.fromBlock.toString(), at: Date.now() };
  savePending(sender, pending);
  const unsure = () => new StillGoingError();

  const a = await ask(op, auth);
  if (a?.status !== "refused") {
    // Sent, or we can't tell: the chain has the last word.
    const r = await waitFor(id, a?.hash ?? null, p.fromBlock, PATIENCE.land);
    if (!r) throw unsure();
    return await conclude(r, op, id, p.fromBlock);
  }

  if (a.code === "stale") {
    // The nonce moved on. Make sure it wasn't this very request that used it.
    let hash: Hex | null;
    try { hash = await findOp(id, p.fromBlock); } catch { throw unsure(); }
    if (hash) {
      const r = await waitFor(id, hash, p.fromBlock, PATIENCE.land);
      if (!r) throw unsure();
      return await conclude(r, op, id, p.fromBlock);
    }
    clearPending(sender);
    nextNonce.delete(sender.toLowerCase());
    return "stale";
  }
  clearPending(sender);
  if (a.code === "busy") throw new StillGoingError(LAST_ONE_BUSY);
  if (a.code === "reverted") {
    const revert = decodeRevert(a.data);
    if (revert) throw new CallRevertedError(revert);
    await simulate();
    throw new CallRevertedError(null);
  }
  throw new NotSentError(a.code);
}

export const __test = { PATIENCE, reset() { chains.clear(); nextNonce.clear(); } };
