import { createElement } from "react";
import { describe, it, expect, beforeAll, vi } from "vitest";

// ── What this proves (the attribution tag, lib/attribution) ───────────────────
// The app's REAL sending code (useSponsoredWrite, useTaggedWrite, sendSponsored,
// makeClaimSDK, celoWallet, SeederChain), driving the DEPLOYED contracts on a
// local fork of Celo mainnet, once per kind of wallet our users have:
//   • a browser wallet (MetaMask, MiniPay), Valora over WalletConnect, a wallet
//     that can send several actions as one, an email wallet whose sends we pay
//     for, and an email wallet paying its own fee when sponsorship is down;
//   • the server's own wallets.
// For every transaction: the money or drop ends up where it should, and Celo's
// own reader (verifyTx, what Prezenti uses) finds our code in it.
//
// Nothing can reach mainnet: every RPC call made by app code is pointed at the
// fork, and any other request fails the test. Wallets are throwaway keys made
// here, or real addresses impersonated on the fork.

const h = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_MAGIC_KEY = "pk_test_fork";
  process.env.NEXT_PUBLIC_ALCHEMY_API_KEY = "fork";
  process.env.NEXT_PUBLIC_ALCHEMY_POLICY_ID = "fork";
  delete process.env.NEXT_PUBLIC_SPONSOR_DISABLED;
  const RPC = `http://127.0.0.1:${process.env.FORK_PORT ?? 8547}`;
  return {
    RPC,
    config: null as unknown,
    events: [] as string[],
    /** Stands in for Magic's servers; each test decides who is signed in and how sends go. */
    magic: { address: null as string | null, send: null as null | ((calls: { to: string; data: string; value: string }[]) => Promise<{ transactionHash: string }>) },
  };
});

vi.mock("viem", async (orig) => {
  const v = await orig<typeof import("viem")>();
  return { ...v, http: (_url?: string, o?: object) => v.http(h.RPC, { timeout: 90_000, ...o }) };
});
vi.mock("@/lib/wagmi", () => ({ get wagmiConfig() { return h.config; } }));
vi.mock("@/lib/analytics", () => ({ track: (name: string) => { h.events.push(name); } }));
vi.mock("magic-sdk", () => ({
  Magic: class {
    user = {
      isLoggedIn: async () => h.magic.address !== null,
      getInfo: async () => ({ publicAddress: h.magic.address }),
    };
    smartAccount = { sendTransaction: ({ calls }: { calls: { to: string; data: string; value: string }[] }) => h.magic.send!(calls) };
  },
}));
vi.mock("@magic-ext/smart-account", () => ({ SmartAccountExtension: class {} }));

import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, createConfig, createConnector } from "wagmi";
import { connect, getWalletClient } from "wagmi/actions";
import {
  createPublicClient, createTestClient, createWalletClient, custom, decodeEventLog, encodeFunctionData, encodePacked, http,
  concatHex, keccak256, numberToHex, pad, parseAbi, parseEther, publicActions, toHex, type Abi, type Address, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { verifyTx } from "@celo/attribution-tags";
import {
  ERC20_ABI, GOOD_DROPS_ABI, GOOD_DROPS_ADDRESS, GOOD_DROPS_BADGES_ABI, GOOD_DROPS_BADGES_ADDRESS, G_TOKEN_ADDRESS,
} from "@/lib/contracts";
import { ATTRIBUTION_CODE, ATTRIBUTION_SUFFIX } from "@/lib/attribution";
import { celoWallet } from "@/lib/celoWallet";
import { signClaimProof } from "@/lib/claimProof";
import { FLOW_COUNCIL, FLOW_COUNCIL_ABI, FLOW_RECIPIENT, ballotFor, toBallot } from "@/lib/flowstate";
import { CASH_OUT_PAID_EVENT, GOODCASH_ROUTER, TRANSFER_AND_CALL_ABI, encodeOrderData } from "@/lib/goodcash";
import { makeClaimSDK, makeIdentitySDK } from "@/lib/goodSdk";
import { ENTRY_POINT, __test as sponsorTest } from "@/lib/sponsor";
import { decide } from "@/lib/sponsorPolicy";
import { SeederChain } from "@/lib/alwaysOn/seeder";
import { useSponsoredWrite } from "@/lib/useSponsoredWrite";
import { useTaggedWrite } from "@/lib/useTaggedWrite";
import { IDENTITY_LINK_ABI } from "@/lib/walletLink";

const ID = "0xC361A6E67822a0EDc17D899227dd9FC50BD62F42" as const;
/** The account contract our sponsored email wallets point at (read from mainnet). */
const ACCOUNT_IMPL = "0x77021100bd87b7008e5e1989d0eb38555d0d0000" as const;
const ZERO = "0x0000000000000000000000000000000000000000";
const G = 10n ** 18n;
const ADMIN_ABI = parseAbi([
  "function owner() view returns (address)", "function setGpsSigner(address)", "function setBadgeSigner(address)",
]);
const EP_ABI = parseAbi([
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  "function depositTo(address account) payable",
  "function getUserOpHash((address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature) op) view returns (bytes32)",
  "function handleOps((address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)[] ops, address beneficiary)",
]);
const ACCOUNT_ABI = parseAbi([
  "function execute(address target, uint256 value, bytes data) payable returns (bytes)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls) payable returns (bytes[])",
]);

const rpc = () => http(h.RPC, { timeout: 90_000 });
const test = createTestClient({ chain: celo, mode: "anvil", transport: rpc() }).extend(publicActions);
const pub = createPublicClient({ chain: celo, transport: rpc() });
const signerKey = generatePrivateKey();

const ok = async (hash: Hex) => { const r = await pub.waitForTransactionReceipt({ hash }); expect(r.status).toBe("success"); return r; };
const gBal = (a: Address) => pub.readContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
const now = async () => (await pub.getBlock()).timestamp;
const rootOf = async (a: Address) => ((await pub.readContract({ address: ID, abi: IDENTITY_LINK_ABI, functionName: "getWhitelistedRoot", args: [a] })) as string).toLowerCase();

/** What Celo and Prezenti will read from this transaction. */
async function codesIn(hash: Hex): Promise<readonly string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = (await verifyTx({ client: pub as any, hash })) as any;
  return Array.isArray(r) ? r.flatMap((x) => x?.codes ?? []) : r?.codes ?? [];
}
async function tagged(hash: Hex) {
  const r = await ok(hash);
  expect(await codesIn(hash)).toEqual([ATTRIBUTION_CODE]);
  return r;
}

async function as<T>(who: Address, fn: (w: ReturnType<typeof createWalletClient>) => Promise<T>): Promise<T> {
  await test.impersonateAccount({ address: who });
  await test.setBalance({ address: who, value: parseEther("10") });
  try { return await fn(createWalletClient({ account: who, chain: celo, transport: rpc() })); }
  finally { await test.stopImpersonatingAccount({ address: who }); }
}

function dropIn(logs: { data: Hex; topics: [] | [Hex, ...Hex[]] }[]): bigint {
  for (const log of logs) {
    try {
      const ev = decodeEventLog({ abi: GOOD_DROPS_ABI, data: log.data, topics: log.topics });
      if (ev.eventName === "DropCreated") return (ev.args as { dropId: bigint }).dropId;
    } catch { /* another contract's log */ }
  }
  throw new Error("no DropCreated");
}

// ── A person's wallet, as wagmi sees it ───────────────────────────────────────
type Tx = { to: Address; data?: Hex; value?: Hex };
type WalletKind = { id: string; peer?: string; batches?: boolean; refuses?: boolean };

/** Signs with a local key, or (given an address) sends as that address on the fork. */
function walletProvider(who: PrivateKeyAccount | Address, kind: WalletKind, asked: Tx[]) {
  const address = typeof who === "string" ? who : who.address;
  const client = createWalletClient({ account: who, chain: celo, transport: rpc() });
  const batches = new Map<string, Hex>();
  return {
    session: kind.peer ? { peer: { metadata: { name: kind.peer } } } : undefined,
    on() {}, removeListener() {},
    async request({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> {
      switch (method) {
        case "eth_accounts": case "eth_requestAccounts": return [address];
        case "eth_chainId": return toHex(celo.id);
        case "eth_sendTransaction": {
          const t = params![0] as Tx;
          asked.push(t);
          if (kind.refuses) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
          return client.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : undefined } as never);
        }
        case "wallet_getCapabilities":
          if (!kind.batches) throw Object.assign(new Error("not supported"), { code: -32601 });
          return { [toHex(celo.id)]: { atomic: { status: "supported" } } };
        case "wallet_sendCalls": {
          const { calls } = params![0] as { calls: Tx[] };
          asked.push(...calls);
          // A wallet that batches is a smart account: one transaction, all or nothing.
          const hash = await client.writeContract({
            address, abi: ACCOUNT_ABI, functionName: "executeBatch",
            args: [calls.map((c) => ({ target: c.to, value: BigInt(c.value ?? 0), data: c.data ?? "0x" }))],
          } as never);
          batches.set(hash, hash);
          return { id: hash };
        }
        case "wallet_getCallsStatus": {
          const hash = batches.get(params![0] as string)!;
          const r = await pub.waitForTransactionReceipt({ hash });
          return {
            version: "2.0.0", id: hash, chainId: toHex(celo.id), atomic: true, status: r.status === "success" ? 200 : 500,
            receipts: [{ transactionHash: hash, blockHash: r.blockHash, blockNumber: toHex(r.blockNumber), gasUsed: toHex(r.gasUsed), status: r.status === "success" ? "0x1" : "0x0", logs: [] }],
          };
        }
        default:
          return pub.request({ method, params } as never);
      }
    },
  };
}

/** Connect a wallet and return the app's own send functions for it, from the real hooks. */
async function signIn(who: PrivateKeyAccount | Address, kind: WalletKind) {
  const asked: Tx[] = [];
  const provider = walletProvider(who, kind, asked);
  const address = typeof who === "string" ? who : who.address;
  const connector = createConnector(() => ({
    id: kind.id, name: kind.id, type: kind.id,
    connect: async () => ({ accounts: [address], chainId: celo.id }) as never,
    disconnect: async () => {},
    getAccounts: async () => [address],
    getChainId: async () => celo.id,
    getProvider: async () => provider,
    isAuthorized: async () => true,
    onAccountsChanged() {}, onChainChanged() {}, onDisconnect() {},
  }));
  const config = createConfig({ chains: [celo], connectors: [connector], transports: { [celo.id]: rpc() }, storage: null, multiInjectedProviderDiscovery: false });
  await connect(config, { connector: config.connectors[0] } as never);
  h.config = config;

  let app!: ReturnType<typeof useSponsoredWrite> & { tagged: ReturnType<typeof useTaggedWrite> };
  function Screen() {
    const s = useSponsoredWrite();
    const tagged = useTaggedWrite();
    app = { ...s, tagged };
    return null;
  }
  renderToString(createElement(WagmiProvider, { config, reconnectOnMount: false } as never,
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Screen))));
  return { ...app, asked, address, config };
}
type App = Awaited<ReturnType<typeof signIn>>;

// ── The sponsored route: what Alchemy's bundler does with Magic's calls ───────
const bundler = privateKeyToAccount(generatePrivateKey());
let opsSeen: Hex[] = [];
/** Build, sign and land a real user operation for this email wallet. */
function sponsorFor(owner: PrivateKeyAccount) {
  return async (calls: { to: string; data: string; value: string }[]) => {
    const list = calls.map((c) => ({ target: c.to as Address, value: BigInt(c.value), data: c.data as Hex }));
    const callData = list.length === 1
      ? encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "execute", args: [list[0].target, list[0].value, list[0].data] })
      : encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "executeBatch", args: [list] });
    // The same question Alchemy asks our webhook before paying.
    const verdict = decide(callData, (await rootOf(owner.address)) !== ZERO);
    if (!verdict.ok) throw new Error("sponsorship refused");
    opsSeen.push(callData);

    const gasPrice = (await pub.getGasPrice()) * 2n;
    const op = {
      sender: owner.address,
      nonce: await pub.readContract({ address: ENTRY_POINT, abi: EP_ABI, functionName: "getNonce", args: [owner.address, 1n] }),
      initCode: "0x" as Hex, callData,
      accountGasLimits: concatHex([numberToHex(500_000n, { size: 16 }), numberToHex(3_000_000n, { size: 16 })]),
      preVerificationGas: 100_000n,
      gasFees: concatHex([numberToHex(gasPrice, { size: 16 }), numberToHex(gasPrice, { size: 16 })]),
      paymasterAndData: "0x" as Hex, signature: "0x" as Hex,
    };
    const opHash = await pub.readContract({ address: ENTRY_POINT, abi: EP_ABI, functionName: "getUserOpHash", args: [op] });
    op.signature = concatHex(["0xff00", await owner.signMessage({ message: { raw: opHash } })]);
    const w = createWalletClient({ account: bundler, chain: celo, transport: rpc() });
    const hash = await w.writeContract({ address: ENTRY_POINT, abi: EP_ABI, functionName: "handleOps", args: [[op], bundler.address], gas: 6_000_000n });
    return { transactionHash: hash };
  };
}
async function upgrade(who: Address) {
  await test.setCode({ address: who, bytecode: concatHex(["0xef0100", ACCOUNT_IMPL]) });
}

// ── People ────────────────────────────────────────────────────────────────────
const roots: Address[] = [];      // verified wallets with nothing linked yet
const people: Address[] = [];     // recent players
let funder: Address;
const PEOPLE = 10; // one per newPerson() below

/** A new wallet belonging to a verified person, holding G$ and (optionally) CELO. */
async function newPerson(celoWei = parseEther("10")) {
  const key = privateKeyToAccount(generatePrivateKey());
  const root = roots.pop();
  if (!root) throw new Error("ran out of verified wallets");
  // The link is the switch-to-email page's own transaction, so it's checked too.
  await test.impersonateAccount({ address: root });
  await test.setBalance({ address: root, value: parseEther("10") });
  const old = await signIn(root, { id: "injected" });
  await tagged(await old.tagged({ address: ID, abi: IDENTITY_LINK_ABI, functionName: "connectAccount", args: [key.address], chainId: celo.id }));
  await test.stopImpersonatingAccount({ address: root });
  expect(await rootOf(key.address)).toBe(root.toLowerCase());
  await as(funder, async (w) => ok(await w.writeContract({ account: funder, chain: celo, address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [key.address, 60n * G] })));
  await test.setBalance({ address: key.address, value: celoWei });
  return key;
}

/** A drop hidden by someone else, for this person to claim. */
async function someoneHides(amount: bigint): Promise<bigint> {
  return as(funder, async (w) => {
    await ok(await w.writeContract({ account: funder, chain: celo, address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [GOOD_DROPS_ADDRESS, amount] }));
    const r = await ok(await w.writeContract({
      account: funder, chain: celo, address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, functionName: "createDrop",
      args: [6_524_400, 3_379_200, amount, Number((await now()) + 7200n), "e2e"],
    }));
    return dropIn(r.logs);
  });
}

/** Hide a drop, claim someone's, send G$, take the drop back: each lands, each is tagged. */
async function aDayInTheApp(app: App) {
  const friend = privateKeyToAccount(generatePrivateKey()).address;
  const abi = GOOD_DROPS_ABI as unknown as Abi;

  await tagged(await app.writeContractAsync({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [GOOD_DROPS_ADDRESS, 20n * G] }));
  const made = await tagged(await app.writeContractAsync({
    address: GOOD_DROPS_ADDRESS, abi, functionName: "createDrop", args: [6_524_400, 3_379_200, 20n * G, Number((await now()) + 7200n), "by the gate"],
  }));
  const mine = dropIn(made.logs);

  const id = await someoneHides(7n * G);
  const deadline = (await now()) + 90n;
  const sig = await signClaimProof(signerKey, id, app.address, deadline);
  const before = await gBal(app.address);
  await tagged(await app.writeContractAsync({ address: GOOD_DROPS_ADDRESS, abi, functionName: "claimWithProof", args: [id, deadline, sig] }, { onToppingUp: () => {} }));
  expect((await gBal(app.address)) - before).toBeGreaterThanOrEqual(7n * G);

  await tagged(await app.writeContractAsync({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [friend, 3n * G] }));
  expect(await gBal(friend)).toBe(3n * G);

  const snap = await test.snapshot();
  await test.increaseTime({ seconds: 3 * 3600 });
  await test.mine({ blocks: 1 });
  const low = await gBal(app.address);
  await tagged(await app.writeContractAsync({ address: GOOD_DROPS_ADDRESS, abi, functionName: "reclaimExpired", args: [mine] }));
  expect((await gBal(app.address)) - low).toBeGreaterThanOrEqual(20n * G);
  await test.revert({ id: snap });
}

const cashOutSteps = (payTo: Address, friend: Address, deadline: bigint) => [
  { address: G_TOKEN_ADDRESS, abi: TRANSFER_AND_CALL_ABI, functionName: "transferAndCall", args: [GOODCASH_ROUTER, 30n * G,
    encodeOrderData({ route: 0, minOut: 10n, deadline, payTo, payAmount: 10n, ref: pad("0x01") })] },
  { address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [friend, 1n * G] },
];
const paidOut = (logs: { address: Address; data: Hex; topics: [] | [Hex, ...Hex[]] }[]) => logs.some((l) => {
  if (l.address.toLowerCase() !== GOODCASH_ROUTER.toLowerCase()) return false;
  try { decodeEventLog({ abi: [CASH_OUT_PAID_EVENT], data: l.data, topics: l.topics }); return true; } catch { return false; }
});

beforeAll(async () => {
  // Recent players, from the contract's own events. Read straight from mainnet
  // (reads only; a fork fetches every storage slot one by one, which takes minutes).
  const live = createPublicClient({ chain: celo, transport: custom({
    request: async ({ method, params }) => {
      if (!["eth_call", "eth_getLogs", "eth_blockNumber", "eth_chainId"].includes(method)) throw new Error(`read only: ${method}`);
      const r = await fetch(process.env.FORK_UPSTREAM ?? "https://forno.celo.org", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const j = (await r.json()) as { result?: unknown; error?: { message: string } };
      if (j.error) throw new Error(j.error.message);
      return j.result;
    },
  }) });
  const head = await live.getBlockNumber();
  const seen = new Set<Address>();
  for (let i = 0n; i < 40n && seen.size < 400; i++) {
    const logs = await live.getContractEvents({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, eventName: "DropClaimed", fromBlock: head - (i + 1n) * 4000n, toBlock: head - i * 4000n - 1n });
    for (const l of logs) { const a = l.args as { claimer: Address; dropper: Address }; seen.add(a.claimer); seen.add(a.dropper); }
  }
  people.push(...seen);
  // Read everyone at once: one request each would take minutes through a fork.
  const all = await live.multicall({ allowFailure: false, batchSize: 4096, contracts: people.flatMap((a) => [
    { address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [a] },
    { address: ID, abi: IDENTITY_LINK_ABI, functionName: "getWhitelistedRoot", args: [a] },
    { address: ID, abi: IDENTITY_LINK_ABI, functionName: "connectedAccounts", args: [a] },
  ] as never[]) }) as unknown[];
  people.forEach((a, i) => {
    const [bal, root, link] = all.slice(i * 3, i * 3 + 3) as [bigint, string, string];
    if (!funder && bal >= 2000n * G) funder = a;
    else if (roots.length < PEOPLE && root.toLowerCase() === a.toLowerCase() && link === ZERO) roots.push(a);
  });
  if (!funder || roots.length < PEOPLE) throw new Error(`not enough recent players (${people.length} seen, ${roots.length} verified, funder ${!!funder})`);

  // From here on, fail loudly if anything tries to leave this machine.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(h.RPC)) throw new Error(`blocked request to ${url}`);
    return real(input, init);
  });
  vi.stubGlobal("window", { location: { href: "https://gooddrops.xyz/", origin: "https://gooddrops.xyz" }, addEventListener() {}, removeEventListener() {} });

  const signer = privateKeyToAccount(signerKey).address;
  for (const [address, functionName] of [[GOOD_DROPS_ADDRESS, "setGpsSigner"], [GOOD_DROPS_BADGES_ADDRESS, "setBadgeSigner"]] as const) {
    const owner = await pub.readContract({ address, abi: ADMIN_ABI, functionName: "owner" });
    await as(owner, async (w) => ok(await w.writeContract({ account: owner, chain: celo, address, abi: ADMIN_ABI, functionName, args: [signer] })));
  }
  await test.setBalance({ address: bundler.address, value: parseEther("100") });

});

describe("people's wallets", () => {
  it("MetaMask and MiniPay", async () => {
    const app = await signIn(await newPerson(), { id: "injected" });
    await aDayInTheApp(app);
    expect(app.asked.every((t) => t.data!.endsWith(ATTRIBUTION_SUFFIX.slice(2)))).toBe(true);
  });

  it("Valora over WalletConnect, with no CELO but a dollar balance", async () => {
    const app = await signIn(await newPerson(), { id: "walletConnect", peer: "Valora" });
    await aDayInTheApp(app);

    // No CELO: the fee check must still let Valora through to its own screen.
    const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e" as const;
    const id = await someoneHides(2n * G);
    const deadline = (await now()) + 90n;
    const sig = await signClaimProof(signerKey, id, app.address, deadline);
    await test.setBalance({ address: app.address, value: 0n });
    const claim = () => app.writeContractAsync({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI as unknown as Abi, functionName: "claimWithProof", args: [id, deadline, sig] }, { onToppingUp: () => {} });
    const n = app.asked.length;
    await expect(claim()).rejects.toThrow("not enough celo for gas"); // no dollars either: stopped as before
    expect(app.asked.length).toBe(n);
    // Give it dollars by impersonating a holder: any wallet among recent players may have some.
    for (const a of people) {
      const bal = await pub.readContract({ address: USDT, abi: ERC20_ABI, functionName: "balanceOf", args: [a] }) as bigint;
      if (bal < 200_000n) continue;
      await as(a, async (w) => ok(await w.writeContract({ account: a, chain: celo, address: USDT, abi: ERC20_ABI, functionName: "transfer", args: [app.address, 200_000n] })));
      await claim().catch(() => {}); // the fork can't charge fees in dollars; what matters is that the wallet was asked
      expect(app.asked.length).toBe(n + 1);
      expect(app.asked[n].data!.endsWith(ATTRIBUTION_SUFFIX.slice(2))).toBe(true);
      return;
    }
    throw new Error("no dollar holder found among recent players");
  });

  it("cash out from a wallet that approves one step at a time", async () => {
    const app = await signIn(await newPerson(), { id: "injected" });
    const [payTo, fee] = [generatePrivateKey(), generatePrivateKey()].map((k) => privateKeyToAccount(k).address);
    const hashes = await app.writeBatchAsync(cashOutSteps(payTo, fee, (await now()) + 600n));
    expect(hashes).toHaveLength(2);
    expect(paidOut((await tagged(hashes[0])).logs)).toBe(true);
    await tagged(hashes[1]);
    expect(await gBal(fee)).toBe(1n * G);
  });

  it("cash out from a wallet that sends several actions as one", async () => {
    const key = await newPerson();
    await upgrade(key.address);
    const app = await signIn(key, { id: "injected", batches: true });
    const [payTo, fee] = [generatePrivateKey(), generatePrivateKey()].map((k) => privateKeyToAccount(k).address);
    const hashes = await app.writeBatchAsync(cashOutSteps(payTo, fee, (await now()) + 600n));
    expect(hashes).toHaveLength(1);
    expect(paidOut((await ok(hashes[0])).logs)).toBe(true);
    expect(await gBal(fee)).toBe(1n * G);
    expect(app.asked.map((t) => t.data!.endsWith(ATTRIBUTION_SUFFIX.slice(2)))).toEqual([true, true]);
  });

  it("saying no in the wallet still reads as saying no, and nothing is sent", async () => {
    const app = await signIn(await newPerson(), { id: "injected", refuses: true });
    await expect(app.writeContractAsync({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [funder, 1n] })).rejects.toThrow(/User rejected/);
    expect(await pub.getTransactionCount({ address: app.address })).toBe(0);
  });
});

describe("email wallets", () => {
  it("with us paying: no CELO needed, approved by our webhook's rules, every send tagged", async () => {
    const key = await newPerson(0n);
    await upgrade(key.address);
    await as(funder, async (w) => ok(await w.writeContract({ account: funder, chain: celo, address: ENTRY_POINT, abi: EP_ABI, functionName: "depositTo", args: [key.address], value: parseEther("9") })));
    sponsorTest.reset(); opsSeen = []; h.events.length = 0;
    h.magic.address = key.address; h.magic.send = sponsorFor(key);

    const app = await signIn(key, { id: "magic" });
    await aDayInTheApp(app);
    expect(app.asked).toEqual([]);          // never went the normal way
    expect(opsSeen).toHaveLength(5);
    expect(h.events).not.toContain("tx_sponsor_fallback");

    const [payTo, fee] = [generatePrivateKey(), generatePrivateKey()].map((k) => privateKeyToAccount(k).address);
    const hashes = await app.writeBatchAsync(cashOutSteps(payTo, fee, (await now()) + 600n));
    expect(hashes).toHaveLength(1);
    const r = await ok(hashes[0]);
    expect(paidOut(r.logs)).toBe(true);
    expect(await gBal(fee)).toBe(1n * G);
    expect(new Set(await codesIn(hashes[0]))).toEqual(new Set([ATTRIBUTION_CODE]));
    expect(await pub.getBalance({ address: key.address })).toBe(0n);
  });

  it("a drop someone else got first still says so", async () => {
    const key = await newPerson(0n);
    await upgrade(key.address);
    await as(funder, async (w) => ok(await w.writeContract({ account: funder, chain: celo, address: ENTRY_POINT, abi: EP_ABI, functionName: "depositTo", args: [key.address], value: parseEther("9") })));
    sponsorTest.reset();
    h.magic.address = key.address; h.magic.send = sponsorFor(key);
    const app = await signIn(key, { id: "magic" });
    const id = await someoneHides(2n * G);
    const claim = async (secs: bigint) => {
      const deadline = (await now()) + secs;
      const sig = await signClaimProof(signerKey, id, app.address, deadline);
      return app.writeContractAsync({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI as unknown as Abi, functionName: "claimWithProof", args: [id, deadline, sig] });
    };
    await tagged(await claim(60n));
    await expect(claim(90n)).rejects.toThrow(/AlreadyClaimed/);
  });

  it("when sponsorship is down: falls back to the wallet's own fee", async () => {
    const key = await newPerson();
    sponsorTest.reset(); h.events.length = 0;
    h.magic.address = key.address; h.magic.send = async () => { throw new Error("policy limit reached"); };
    const app = await signIn(key, { id: "magic" });
    await aDayInTheApp(app);
    expect(h.events).toContain("tx_sponsor_fallback");
    expect(app.asked).toHaveLength(5);
  });
});

describe("other sends", () => {
  it("the daily GoodDollar claim", async () => {
    const key = await newPerson();
    const root = await rootOf(key.address);
    await test.increaseTime({ seconds: 86_400 }); // a new day, so nobody has claimed yet
    await test.mine({ blocks: 1 });
    expect(await rootOf(key.address)).toBe(root);
    const wallet = await getWalletClient((await signIn(key, { id: "injected" })).config); // what useWalletClient gives the app
    const sdk = makeClaimSDK({ account: key.address, publicClient: pub, walletClient: wallet, identitySDK: makeIdentitySDK(pub, wallet) });
    const before = await gBal(key.address);
    const r = (await sdk.claim()) as { transactionHash: Hex };
    await tagged(r.transactionHash);
    expect(await gBal(key.address)).toBeGreaterThan(before);
  });

  it("a Flow State vote", async () => {
    for (const a of people) {
      const [voter, votes] = await Promise.all([
        pub.readContract({ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI, functionName: "getVoter", args: [a] }),
        pub.readContract({ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI, functionName: "getVotes", args: [a] }).catch(() => []),
      ]);
      const b = toBallot(voter, votes);
      if (!b.isVoter || b.available <= 0) continue;
      await test.impersonateAccount({ address: a });
      await test.setBalance({ address: a, value: parseEther("10") });
      const app = await signIn(a, { id: "injected" });
      await tagged(await app.writeContractAsync({ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [ballotFor(b)] }));
      const after = await pub.readContract({ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI, functionName: "getVotes", args: [a] });
      expect(after.find((v) => v.recipient.toLowerCase() === FLOW_RECIPIENT.toLowerCase())?.amount).toBe(BigInt(b.forUs + b.available));
      return;
    }
    throw new Error("no voter with free votes among recent players");
  });

  it("the server's wallets: badges, rewards, Always On drops", async () => {
    const server = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: server.address, value: parseEther("10") });
    const wallet = celoWallet(server);
    const friend = privateKeyToAccount(generatePrivateKey()).address;

    const typeId = BigInt(keccak256(toHex("e2e-badge")));
    const deadline = (await now()) + 600n;
    const digest = keccak256(encodePacked(["string", "uint256", "address", "address", "uint256", "uint256"], ["GOODDROPS_BADGE", 42220n, GOOD_DROPS_BADGES_ADDRESS, friend, typeId, deadline]));
    const sig = await privateKeyToAccount(signerKey).signMessage({ message: { raw: digest } });
    await tagged(await wallet.writeContract({ address: GOOD_DROPS_BADGES_ADDRESS, abi: GOOD_DROPS_BADGES_ABI, functionName: "mint", args: [friend, typeId, deadline, sig] }));
    expect(await pub.readContract({ address: GOOD_DROPS_BADGES_ADDRESS, abi: GOOD_DROPS_BADGES_ABI, functionName: "hasBadge", args: [friend, typeId] })).toBe(true);

    await as(funder, async (w) => ok(await w.writeContract({ account: funder, chain: celo, address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [server.address, 50n * G] })));
    const chain = new SeederChain({ address: server.address, wallet, pub, gToken: G_TOKEN_ADDRESS, goodDrops: GOOD_DROPS_ADDRESS } as never);
    const note = async () => {};
    await tagged((await chain.pull(funder, 50n * G, note)).tx as Hex);
    await chain.prepare();
    const many = await chain.createMany([{ lat: 6.5244, lng: 3.3792 }, { lat: 6.5245, lng: 3.3793 }], 10n * G, Number((await now()) + 7200n), "e2e", note);
    await tagged(many.tx as Hex);
    expect(many.ids).toHaveLength(2);
    await tagged((await chain.refund(friend, 5n * G, note)).tx as Hex);
    expect(await gBal(friend)).toBe(5n * G);
  });

  it("plain CELO to an upgraded email wallet stays untagged, because a tag would bounce it", async () => {
    const server = privateKeyToAccount(generatePrivateKey());
    await test.setBalance({ address: server.address, value: parseEther("1") });
    const email = privateKeyToAccount(generatePrivateKey()).address;
    await upgrade(email);
    await ok(await celoWallet(server).sendTransaction({ to: email, value: 1000n }));
    expect(await pub.getBalance({ address: email })).toBe(1000n);
    await expect(pub.call({ account: server.address, to: email, value: 1000n, data: ATTRIBUTION_SUFFIX })).rejects.toThrow();
  });
});
