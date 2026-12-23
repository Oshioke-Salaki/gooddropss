"use client";
// Asks an email wallet (Magic) for the two signatures our gas server needs.
// Neither shows a window, and neither sends anything.
//
// Magic doesn't say exactly how it signs these, so nothing is taken on trust:
// each signature is checked here, and one that isn't right never leaves the browser.

import type { Magic } from "magic-sdk";
import { hexToBigInt, isAddressEqual, numberToHex, parseSignature, recoverMessageAddress, type Address, type Hex } from "viem";
import { recoverAuthorizationAddress } from "viem/utils";
import { ACCOUNT_IMPL, CELO_CHAIN_ID, opHash, wrapSignature, type SignedAuth, type SignedOp } from "./op";

/** What we need from the wallet. */
export interface Signer {
  signOp(op: Omit<SignedOp, "signature">): Promise<SignedOp>;
  signAuth(sender: Address, nonce: number): Promise<SignedAuth>;
}

export class BadSignatureError extends Error {
  constructor(what: string) { super(`wallet signed the ${what} differently than expected`); this.name = "BadSignatureError"; }
}

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const pad32 = (h: string): Hex => numberToHex(hexToBigInt(h.startsWith("0x") ? (h as Hex) : `0x${h}`), { size: 32 });

export function magicSigner(m: Pick<Magic, "rpcProvider" | "wallet">): Signer {
  return {
    async signOp(op) {
      const id = opHash(op);
      const raw = await m.rpcProvider.request({ method: "personal_sign", params: [id, op.sender] }) as Hex;
      // Rebuild it as r, s, v so every wallet's style ends up the same 65 bytes.
      let sig: Hex;
      try {
        const p = parseSignature(raw);
        sig = `0x${p.r.slice(2)}${p.s.slice(2)}${p.yParity ? "1c" : "1b"}`;
        if (!isAddressEqual(await recoverMessageAddress({ message: { raw: id }, signature: sig }), op.sender)) throw 0;
      } catch { throw new BadSignatureError("request"); }
      return { ...op, signature: wrapSignature(sig) };
    },
    async signAuth(sender, nonce) {
      const a = await m.wallet.sign7702Authorization({ contractAddress: ACCOUNT_IMPL, chainId: CELO_CHAIN_ID, nonce });
      try {
        const v = Number(a.v);
        const auth: SignedAuth = { address: ACCOUNT_IMPL, chainId: CELO_CHAIN_ID, nonce, r: pad32(a.r), s: pad32(a.s), yParity: (v >= 27 ? v - 27 : v) as 0 | 1 };
        // The chain ignores the upper-half form of a signature; flip it to the same signature's lower form.
        const s = hexToBigInt(auth.s);
        if (s > N / 2n) { auth.s = numberToHex(N - s, { size: 32 }); auth.yParity = auth.yParity ? 0 : 1; }
        if (!isAddressEqual(await recoverAuthorizationAddress({ authorization: auth }), sender)) throw 0;
        return auth;
      } catch { throw new BadSignatureError("authorization"); }
    },
  };
}
