// The reward wallet as a BonusSender: its G$ balance, and a G$ transfer out of
// it. Refuses to exist unless GAS_FAUCET_KEY really is the reward wallet, so a
// misconfigured key can never send from some other account.
//
// Server only.

import { createPublicClient, createWalletClient, http, getAddress, erc20Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { normalizePk } from "@/lib/pk";
import { G_TOKEN_ADDRESS, REWARD_WALLET_ADDRESS } from "@/lib/contracts";
import type { BonusSender } from "@/lib/bonusQueue";

const RPC = "https://forno.celo.org";
const REWARD_WALLET = getAddress(REWARD_WALLET_ADDRESS);

export function rewardSender(): BonusSender | null {
  const key = normalizePk(process.env.GAS_FAUCET_KEY);
  if (!key) return null;
  const account = privateKeyToAccount(key);
  if (getAddress(account.address) !== REWARD_WALLET) return null;
  const publicClient = createPublicClient({ chain: celo, transport: http(RPC) });
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC) });
  return {
    balance: async () => (await publicClient.readContract({
      address: G_TOKEN_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [REWARD_WALLET],
    })) as bigint,
    transfer: (to, wei) => {
      const dest = getAddress(to);
      // Belt and braces: a bonus can never be "paid" back into the wallet it came from.
      if (dest === REWARD_WALLET) return Promise.reject(new Error("refusing to pay the reward wallet itself"));
      return wallet.writeContract({
        address: G_TOKEN_ADDRESS, abi: erc20Abi, functionName: "transfer", args: [dest, wei],
      });
    },
  };
}
