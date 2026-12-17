// The one way the server sends transactions: a Celo wallet for a private-key
// account, with our attribution tag on every contract call (lib/attribution).
//
// Server only.

import { createWalletClient, http, type PrivateKeyAccount } from "viem";
import { celo } from "viem/chains";
import { withTag } from "@/lib/attribution";

const RPC = "https://forno.celo.org";

export function celoWallet(account: PrivateKeyAccount) {
  return withTag(createWalletClient({ account, chain: celo, transport: http(RPC) }));
}
