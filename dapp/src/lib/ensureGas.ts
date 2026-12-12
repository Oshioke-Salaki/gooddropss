import { erc20Abi } from "viem";
import { getAccount } from "@wagmi/core";
import { publicClient } from "@/lib/publicClient";
import { weiNeeded } from "@/lib/gasNeeds";
import { wagmiConfig } from "@/lib/wagmi";
import { isValoraBrowser } from "@/lib/valora";

// Celo's dollar stablecoins that Valora can pay network fees in (read on chain,
// Dec 2026): USDm (formerly cUSD, 18 decimals), USDC and USDT (6 decimals).
const FEE_STABLES: { address: `0x${string}`; decimals: number }[] = [
  { address: "0x765DE816845861e75A25fCA122bb6898B8B1282a", decimals: 18 },
  { address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", decimals: 6 },
  { address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", decimals: 6 },
];
/** A dollar stablecoin balance at least this big covers a GoodDrops fee many times over. */
const STABLE_FEE_FLOOR_CENTS = 10n;

/**
 * Is the connected wallet Valora? Valora pays a dapp's network fee in whichever
 * fee currency the person holds (CELO or a dollar stablecoin; wallet-stack
 * prepareTransactions over feeCurrenciesSelector), so CELO alone says nothing.
 * True inside Valora's browser, or when paired with Valora over WalletConnect.
 */
async function isValoraWallet(): Promise<boolean> {
  if (isValoraBrowser()) return true;
  try {
    const { connector } = getAccount(wagmiConfig);
    if (connector?.id !== "walletConnect") return false;
    const provider = (await connector.getProvider()) as { session?: { peer?: { metadata?: { name?: string } } } } | undefined;
    return /valora/i.test(provider?.session?.peer?.metadata?.name ?? "");
  } catch {
    return false;
  }
}

/** Does this wallet hold enough of a fee-paying dollar stablecoin? */
async function holdsFeeStable(address: `0x${string}`): Promise<boolean> {
  const balances = await Promise.all(FEE_STABLES.map((t) =>
    publicClient.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address] })
      .then((b) => b * 100n >= STABLE_FEE_FLOOR_CENTS * 10n ** BigInt(t.decimals), () => false)));
  return balances.some(Boolean);
}

/** Thrown when a wallet can't pay the network fee. Its message maps to the "gas" error. */
export class NotEnoughGasError extends Error {
  constructor() { super("not enough celo for gas"); this.name = "NotEnoughGasError"; }
}

/** Short on CELO because today's free transactions are used up ("dailyLimit"). */
export class DailyFreeLimitError extends NotEnoughGasError {
  constructor() { super(); this.message = "daily free transactions used"; this.name = "DailyFreeLimitError"; }
}

/** Free transactions this person has left today, or null if we can't tell. */
async function freeLeftToday(address: `0x${string}`): Promise<number | null> {
  try {
    const res = await fetch(`/api/sponsor/left?address=${address}`, { cache: "no-store" });
    const d = (await res.json()) as { left?: number | null };
    return typeof d.left === "number" ? d.left : null;
  } catch { return null; }
}

/**
 * The gas check for when a sponsored send was refused. Same as
 * ensureGasForClaim, but a wallet that's short because it used today's free
 * transactions is told exactly that (one small read, only on this path).
 */
export async function ensureGasAfterSponsor(address: `0x${string}`): Promise<void> {
  try {
    await ensureGasForClaim(address);
  } catch (e) {
    if (e instanceof NotEnoughGasError && (await freeLeftToday(address)) === 0) throw new DailyFreeLimitError();
    throw e;
  }
}

/**
 * Check a wallet can pay gas BEFORE we ask it to sign, so a short wallet gets a
 * clear "ask for gas in the community" message instead of a failed transaction.
 *
 * We no longer top wallets up ourselves (Nov 2026): email and Google wallets
 * have their gas paid, and wallet users ask in the Telegram community.
 *
 * - "Enough" comes from the live gas price (see gasNeeds), not a fixed number.
 * - Throws NotEnoughGasError only when the wallet is definitely short; if the
 *   chain can't be read, the action goes ahead and reports its own result.
 * - Valora pays fees in dollar stablecoins too, so a Valora wallet with no CELO
 *   but some USDm / USDC / USDT is not short (every other wallet: CELO only).
 * `_onToppingUp` is kept so callers don't change; nothing is topped up now.
 */
export async function ensureGasForClaim(address: `0x${string}`, _onToppingUp?: () => void): Promise<void> {
  let short = false;
  try {
    const need = weiNeeded(await publicClient.getGasPrice());
    short = (await publicClient.getBalance({ address })) < need;
    // Short on CELO, but Valora can pay the fee in a dollar stablecoin they hold.
    // Valora shows its own clear message if even that isn't enough.
    if (short && (await isValoraWallet()) && (await holdsFeeStable(address))) short = false;
  } catch { /* can't tell: let the action try */ }
  if (short) throw new NotEnoughGasError();
}
