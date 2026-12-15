// The real chain for the always-on engine: the seeding wallet on Celo.
//
// The seeding wallet is its own wallet, used for nothing else, so its nonce
// and its G$ are the engine's alone (the reward wallet's payouts never share
// it). Its key lives only in the server environment (AON_SEEDER_KEY); its
// address is public (NEXT_PUBLIC_AON_SEEDER) because sponsors approve it.
//
// Every write is simulated first, so a call that would fail costs nothing.
// Reads go through one multicall where they can.
//
// Server only.

import { createWalletClient, http, getAddress, erc20Abi, decodeEventLog, type Hex, type PublicClient, type TransactionReceipt, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { publicClient } from "@/lib/publicClient";
import { normalizePk } from "@/lib/pk";
import { G_TOKEN_ADDRESS, GOOD_DROPS_ADDRESS, GOOD_DROPS_ABI } from "@/lib/contracts";
import type { Chain, ChainDrop, Sent, TxResult } from "@/lib/alwaysOn/chain";

const WEI = 10n ** 18n;
/** Approve the contract this much at a time, and top up below the floor. Bounds what a bug could lose. */
const CONTRACT_ALLOWANCE = 200_000n * WEI;
const CONTRACT_ALLOWANCE_FLOOR = 20_000n * WEI;
const RECEIPT_TIMEOUT_MS = 60_000;
const RPC = "https://forno.celo.org";

/** The seeding wallet's public address, or null when not configured. */
export function seederAddress(): `0x${string}` | null {
  const a = process.env.NEXT_PUBLIC_AON_SEEDER;
  try { return a ? getAddress(a) : null; } catch { return null; }
}

/** The configured chain, or why there isn't one. Never throws, never logs the key. */
export function seederChain(): { chain: Chain } | { error: string } {
  const address = seederAddress();
  if (!address) return { error: "NEXT_PUBLIC_AON_SEEDER is not set" };
  const key = normalizePk(process.env.AON_SEEDER_KEY);
  if (!key) return { error: "AON_SEEDER_KEY is not set" };
  const account = privateKeyToAccount(key);
  if (getAddress(account.address) !== address) return { error: "AON_SEEDER_KEY does not match NEXT_PUBLIC_AON_SEEDER" };
  const wallet = createWalletClient({ account, chain: celo, transport: http(RPC) });
  return { chain: new SeederChain({ address, wallet, pub: publicClient as PublicClient, gToken: G_TOKEN_ADDRESS, goodDrops: GOOD_DROPS_ADDRESS }) };
}

export interface SeederWiring {
  address: `0x${string}`;
  wallet: WalletClient;
  pub: PublicClient;
  gToken: `0x${string}`;
  goodDrops: `0x${string}`;
  /** Only for chains viem doesn't know a multicall contract for (the local test chain). */
  multicallAddress?: `0x${string}`;
}

function createdIds(receipt: TransactionReceipt, goodDrops: string): string[] {
  const out: string[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== goodDrops.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: GOOD_DROPS_ABI, data: log.data, topics: log.topics });
      if (ev.eventName === "DropCreated") out.push((ev.args as { dropId: bigint }).dropId.toString());
    } catch { /* another event */ }
  }
  return out;
}

const toE6 = (deg: number) => Math.round(deg * 1e6);

export class SeederChain implements Chain {
  readonly seeder: string;
  private address: `0x${string}`;
  private wallet: WalletClient;
  private pub: PublicClient;
  private g: `0x${string}`;
  private gd: `0x${string}`;
  private mc: { multicallAddress?: `0x${string}` };

  constructor(w: SeederWiring) {
    this.address = w.address;
    this.seeder = w.address.toLowerCase();
    this.wallet = w.wallet;
    this.pub = w.pub;
    this.g = w.gToken;
    this.gd = w.goodDrops;
    this.mc = w.multicallAddress ? { multicallAddress: w.multicallAddress } : {};
  }

  async now() { return Number((await this.pub.getBlock()).timestamp); }
  nonce() { return this.pub.getTransactionCount({ address: this.address, blockTag: "pending" }); }
  celo() { return this.pub.getBalance({ address: this.address }); }
  gBalance() { return this.pub.readContract({ address: this.g, abi: erc20Abi, functionName: "balanceOf", args: [this.address] }); }

  async funds(owners: string[]) {
    const list = owners.map((o) => getAddress(o));
    const res = await this.pub.multicall({
      ...this.mc,
      allowFailure: true,
      contracts: list.flatMap((o) => [
        { address: this.g, abi: erc20Abi, functionName: "balanceOf", args: [o] } as const,
        { address: this.g, abi: erc20Abi, functionName: "allowance", args: [o, this.address] } as const,
      ]),
    });
    // An unreadable value counts as zero: the engine then simply doesn't pull this run.
    const n = (r: (typeof res)[number]) => (r.status === "success" ? (r.result as bigint) : 0n);
    return new Map(list.map((o, i) => [o.toLowerCase(), { balance: n(res[i * 2]), allowance: n(res[i * 2 + 1]) }]));
  }

  async prepare() {
    const a = await this.pub.readContract({ address: this.g, abi: erc20Abi, functionName: "allowance", args: [this.address, this.gd] });
    if (a >= CONTRACT_ALLOWANCE_FLOOR) return;
    const hash = await this.wallet.writeContract({
      account: this.wallet.account!, chain: this.wallet.chain,
      address: this.g, abi: erc20Abi, functionName: "approve", args: [this.gd, CONTRACT_ALLOWANCE],
    });
    const r = await this.pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
    if (r.status !== "success") throw new Error("approve reverted");
  }

  /** Simulate, send, report the hash, wait. */
  private async send(req: Parameters<typeof this.pub.simulateContract>[0], sent: Sent): Promise<TxResult & { ids: string[] }> {
    const { request } = await this.pub.simulateContract({ ...req, account: this.wallet.account! } as Parameters<typeof this.pub.simulateContract>[0]);
    const hash = (await this.wallet.writeContract(request as Parameters<typeof this.wallet.writeContract>[0])) as Hex;
    await sent(hash);
    const r = await this.pub.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
    return { tx: hash, ok: r.status === "success", ids: r.status === "success" ? createdIds(r, this.gd) : [] };
  }

  pull(from: string, wei: bigint, sent: Sent) {
    return this.send({ address: this.g, abi: erc20Abi, functionName: "transferFrom", args: [getAddress(from), this.address, wei] }, sent);
  }

  refund(to: string, wei: bigint, sent: Sent) {
    return this.send({ address: this.g, abi: erc20Abi, functionName: "transfer", args: [getAddress(to), wei] }, sent);
  }

  createMany(points: { lat: number; lng: number }[], weiEach: bigint, expiry: number, hint: string, sent: Sent) {
    return this.send({
      address: this.gd, abi: GOOD_DROPS_ABI, functionName: "createManyDrops",
      args: [points.map((p) => toE6(p.lat)), points.map((p) => toE6(p.lng)), weiEach, expiry, hint],
    }, sent);
  }

  reclaim(ids: string[], sent: Sent) {
    return this.send({ address: this.gd, abi: GOOD_DROPS_ABI, functionName: "reclaimManyExpired", args: [ids.map((x) => BigInt(x))] }, sent);
  }

  async receipt(tx: string) {
    try {
      const r = await this.pub.getTransactionReceipt({ hash: tx as Hex });
      return { status: r.status === "success" ? ("success" as const) : ("reverted" as const), ids: r.status === "success" ? createdIds(r, this.gd) : [] };
    } catch {
      return { status: "unknown" as const, ids: [] };
    }
  }

  async getDrops(ids: string[]): Promise<(ChainDrop | null)[]> {
    if (!ids.length) return [];
    const res = await this.pub.multicall({
      ...this.mc,
      allowFailure: true,
      batchSize: 16_384,
      contracts: ids.map((id) => ({ address: this.gd, abi: GOOD_DROPS_ABI, functionName: "getDrop", args: [BigInt(id)] }) as const),
    });
    return res.map((r) => {
      if (r.status !== "success") return null;
      const d = r.result as unknown as { dropper: string; amount: bigint; status: number; expiry: number | bigint };
      return { dropper: d.dropper.toLowerCase(), amount: BigInt(d.amount), status: Number(d.status), expiry: Number(d.expiry) };
    });
  }
}
