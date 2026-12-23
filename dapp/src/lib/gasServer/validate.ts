// Everything we can decide about a request without storage or the network:
// is it exactly the shape we pay for, and did the wallet's owner sign it?

import { hexToBigInt, recoverMessageAddress, size } from "viem";
import { recoverAuthorizationAddress } from "viem/utils";
import {
  ACCOUNT_IMPL, CELO_CHAIN_ID, authFromWire, decodeCalls, fromWire, isPlainNonce, opHash, unwrapSignature,
  type SignedAuth, type SignedOp,
} from "@/lib/gas/op";
import { decideCalls, type CallKind } from "@/lib/sponsorPolicy";
import type { Hex } from "viem";
import { MAX_CALL_GAS, MAX_VERIFICATION_GAS, MIN_VERIFICATION_GAS } from "./config";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Celo ignores an authorization whose `s` is in the upper half (EIP-2), so we must too. */
const HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

export type Checked = { op: SignedOp; id: Hex; auth?: SignedAuth; kinds: CallKind[] };
export type CheckResult = { ok: true; value: Checked } | { ok: false; why: string };
const no = (why: string): CheckResult => ({ ok: false, why });

export async function check(body: unknown): Promise<CheckResult> {
  const b = (body ?? {}) as Record<string, unknown>;
  const op = fromWire(b.op);
  if (!op) return no("shape");
  const auth = authFromWire(b.auth);
  if (auth === null) return no("auth_shape");

  // Only the plain "owner signs, account runs these calls" lane.
  if (!isPlainNonce(op.nonce)) return no("nonce_lane");
  if (op.callGas === 0n || op.callGas > MAX_CALL_GAS) return no("call_gas");
  if (op.verificationGas < MIN_VERIFICATION_GAS || op.verificationGas > MAX_VERIFICATION_GAS) return no("verification_gas");

  // Whether the person is verified is asked later, from the chain.
  const calls = decodeCalls(op.callData);
  if (!calls) return no("calls");
  const d = decideCalls(calls, true);
  if (!d.ok) return no(d.reason);

  const sig = unwrapSignature(op.signature);
  if (!sig) return no("signature_shape");
  const id = opHash(op);
  try {
    if (!same(await recoverMessageAddress({ message: { raw: id }, signature: sig }), op.sender)) return no("signer");
  } catch { return no("signer"); }

  if (auth) {
    if (auth.chainId !== CELO_CHAIN_ID || !same(auth.address, ACCOUNT_IMPL) || !(await authSignedBy(auth, op.sender))) return no("auth");
  }
  return { ok: true, value: { op, id, auth, kinds: d.kinds } };
}

/** Did `wallet` sign this authorization, in a form the chain accepts? */
export async function authSignedBy(auth: SignedAuth, wallet: string): Promise<boolean> {
  if (size(auth.r) !== 32 || size(auth.s) !== 32 || hexToBigInt(auth.s) > HALF_N) return false;
  try { return same(await recoverAuthorizationAddress({ authorization: auth }), wallet); } catch { return false; }
}
