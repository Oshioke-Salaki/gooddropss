// The tag that marks a Celo transaction as coming from GoodDrops (ERC-8021).
//
// It's 27 bytes after the normal calldata. Contracts ignore trailing bytes, so
// it never changes what a transaction does; Celo and Prezenti read it to see
// what the app brings to the chain. Spec and reader: celo-org/attribution-tags.
//
// Where it's added, so no screen has to think about it:
//   • wallets in the browser (MetaMask, MiniPay, Valora, Magic paying its own
//     fee): lib/useTaggedWrite;
//   • sponsored sends and wallet batches: toCall in lib/sponsor;
//   • GoodDollar's own kit (the daily claim): lib/goodSdk;
//   • the server's wallets: lib/celoWallet.
// attribution.guard.test.ts fails if a new send path skips these.
//
// Only contract calls are tagged, never a plain CELO transfer: an email wallet
// upgraded for sponsorship is a contract too, and refuses CELO that arrives with
// data it doesn't recognise.

import type { Hex } from "viem";

/** The code Prezenti and Celo count us by. Changing it starts a new count. */
export const ATTRIBUTION_CODE = "gooddrops";

/**
 * toDataSuffix(ATTRIBUTION_CODE), written out so the encoder isn't downloaded by
 * every visitor: code, its length (9), schema 0, then the ERC-8021 marker. A test
 * checks it against Celo's own SDK.
 */
export const ATTRIBUTION_SUFFIX: Hex = "0x676f6f6464726f7073090080218021802180218021802180218021";

/** Calldata with our tag at the end. Empty data (a plain transfer) is left alone. */
export function tagCalldata(data: Hex): Hex {
  if (data === "0x" || data.toLowerCase().endsWith(ATTRIBUTION_SUFFIX.slice(2))) return data;
  return `${data}${ATTRIBUTION_SUFFIX.slice(2)}` as Hex;
}

type Write = (args: never) => Promise<Hex>;

/**
 * A viem wallet client whose contract calls carry our tag. Everything else on it
 * (signing, plain transfers, reads) is untouched.
 */
export function withTag<C extends { writeContract: unknown }>(client: C): C {
  const write = client.writeContract as Write;
  return {
    ...client,
    writeContract: (args: object) => write({ ...args, dataSuffix: ATTRIBUTION_SUFFIX } as never),
  };
}
