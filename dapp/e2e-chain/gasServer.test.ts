import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// ── What this proves (our own gas server, lib/gas and lib/gasServer) ──────────
// The app's REAL sending code, talking to the REAL route and server, paying from
// a gas wallet, against the DEPLOYED contracts on a local fork of Celo mainnet:
//   • every action we pay for works, for an upgraded email wallet, a brand-new
//     one and a partner's, all holding no CELO;
//   • attacks are refused before a transaction is made;
//   • whatever breaks, and whenever, one tap never makes two drops or two sends.
//
// Nothing can reach mainnet: every RPC call from app code goes to the fork and
// any other request fails. Storage is in memory (lib/gasServer/testing/redis).

type Rpc = { method: string; params?: unknown[] };
const h = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_MAGIC_KEY = "pk_test_fork";
  process.env.NEXT_PUBLIC_ALCHEMY_API_KEY = "fork";
  process.env.NEXT_PUBLIC_ALCHEMY_POLICY_ID = "fork";
  process.env.NEXT_PUBLIC_PARTNER_MAGIC_KEY = "pk_test_partner";
  process.env.NEXT_PUBLIC_PARTNER_SPONSOR = "1";
  delete process.env.NEXT_PUBLIC_SPONSOR_DISABLED;
  return {
    RPC: `http://127.0.0.1:${process.env.FORK_PORT ?? 8547}`,
    /** Break the network: throw to fail a call before it's made, or `after` it. */
    before: null as null | ((url: string, r: Rpc) => void | Promise<void>),
    after: null as null | ((url: string, r: Rpc) => void | Promise<void>),
    magic: {} as Record<string, unknown>,
    alchemy: [] as unknown[],
    db: null as unknown,
    dbDown: null as null | ((op: string, script: string) => "before" | "after" | null),
    later: [] as Promise<unknown>[],
  };
});

vi.mock("viem", async (orig) => {
  const v = await orig<typeof import("viem")>();
  return {
    ...v,
    http: (url = "", o?: object) => (a: never) => {
      const t = v.http(h.RPC, { timeout: 90_000, ...o, ...(url === h.RPC ? {} : { timeout: 30_000 }) })(a);
      const request = async (r: Rpc) => {
        await h.before?.(url, r);
        const out = await (t.request as (r: Rpc) => Promise<unknown>)(r);
        await h.after?.(url, r);
        return out;
      };
      return { ...t, request };
    },
  };
});
vi.mock("magic-sdk", () => ({ Magic: class { constructor() { return h.magic; } } }));
vi.mock("@magic-ext/smart-account", () => ({ SmartAccountExtension: class {} }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (fn: () => Promise<unknown>) => { h.later.push(fn()); },
}));
vi.mock("@/lib/redis", async (orig) => ({ ...(await orig<typeof import("@/lib/redis")>()), getRedis: () => h.db }));

import {
  concatHex, createPublicClient, createTestClient, createWalletClient, custom, decodeEventLog, encodeFunctionData, http, pad, parseAbi, parseEther, publicActions,
  type Abi, type Address, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { verifyTx } from "@celo/attribution-tags";
import { NextRequest } from "next/server";
import { ERC20_ABI, GOOD_DROPS_ABI, GOOD_DROPS_ADDRESS, G_TOKEN_ADDRESS } from "@/lib/contracts";
import { ATTRIBUTION_CODE } from "@/lib/attribution";
import { signClaimProof } from "@/lib/claimProof";
import { FLOW_COUNCIL, FLOW_COUNCIL_ABI, ballotFor, toBallot } from "@/lib/flowstate";
import { CASH_OUT_PAID_EVENT, GOODCASH_ROUTER, TRANSFER_AND_CALL_ABI, encodeOrderData } from "@/lib/goodcash";
import { IDENTITY_LINK_ABI } from "@/lib/walletLink";
import { ACCOUNT_IMPL, CELO_CHAIN_ID, DELEGATED_CODE, ENTRY_POINT, ENTRY_POINT_ABI, encodeCalls, opHash, toWire, type GasAnswer, type SignedOp } from "@/lib/gas/op";
import { clearPending, loadPending, savePending } from "@/lib/gas/pending";
import { __test as ownTest } from "@/lib/gas/ownGas";
import { __test as switchTest } from "@/lib/gas/switch";
import { LIMITS, MICRO, saveMode, toMicro } from "@/lib/gasServer/config";
import { heal } from "@/lib/gasServer/heal";
import { db, nextNonce, waiting } from "@/lib/gasServer/store";
import { testRedis } from "@/lib/gasServer/testing/redis";
import { keys } from "@/lib/redis";
import { sponsorDay } from "@/lib/sponsorLimits";
import { SponsorUnavailableError, __test as sponsorTest, policyAllows, sendSponsored, settleEarlier, toCall, type WriteParams } from "@/lib/sponsor";
import { giveVotes } from "./fork";
import { GET, POST } from "@/app/api/gas/send/route";

const ID = "0xC361A6E67822a0EDc17D899227dd9FC50BD62F42" as const;
const G = 10n ** 18n;
const GD = GOOD_DROPS_ABI as unknown as Abi;
const rpc = () => http(h.RPC, { timeout: 90_000 });
const test = createTestClient({ chain: celo, mode: "anvil", transport: rpc() }).extend(publicActions);
const pub = createPublicClient({ chain: celo, transport: rpc() });
const signerKey = generatePrivateKey();
const gasKey = generatePrivateKey();
const gas = privateKeyToAccount(gasKey);
const redis = testRedis();

const ok = async (hash: Hex) => { const r = await pub.getTransactionReceipt({ hash }); expect(r.status).toBe("success"); return r; };
const gBal = (a: Address) => pub.readContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
const now = async () => (await pub.getBlock()).timestamp;
const gasTxs = () => pub.getTransactionCount({ address: gas.address });
const stranger = () => privateKeyToAccount(generatePrivateKey()).address;
const settled = async () => { while (h.later.length) await h.later.shift(); };

async function as(who: Address, p: object) {
  await test.impersonateAccount({ address: who });
  await test.setBalance({ address: who, value: parseEther("10") });
  const w = createWalletClient({ account: who, chain: celo, transport: rpc() });
  const r = await pub.waitForTransactionReceipt({ hash: await w.writeContract(p as never) });
  await test.stopImpersonatingAccount({ address: who });
  expect(r.status).toBe("success");
  return r;
}
const dropsIn = (logs: { data: Hex; topics: [] | [Hex, ...Hex[]] }[]) => logs.flatMap((l) => {
  try { const e = decodeEventLog({ abi: GOOD_DROPS_ABI, data: l.data, topics: l.topics }); return e.eventName === "DropCreated" ? [(e.args as { dropId: bigint }).dropId] : []; } catch { return []; }
});

// ── People ───────────────────────────────────────────────────────────────────
const roots: Address[] = [];
let funder: Address;

/** A verified person's email wallet with G$ and no CELO; `upgraded` as most already are. */
async function person(upgraded = true): Promise<PrivateKeyAccount> {
  const key = privateKeyToAccount(generatePrivateKey());
  await as(roots.pop()!, { address: ID, abi: IDENTITY_LINK_ABI, functionName: "connectAccount", args: [key.address] });
  await as(funder, { address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [key.address, 200n * G] });
  if (upgraded) await test.setCode({ address: key.address, bytecode: DELEGATED_CODE });
  return key;
}
/** Sign in: Magic now signs for this wallet, the way Magic does (silently, v as 27/28). */
function signIn(key: PrivateKeyAccount) {
  sponsorTest.reset(); ownTest.reset(); switchTest.reset();
  sessionStorage.removeItem("gd:sponsor-off-until"); // an earlier test's failed sponsorship must not carry over
  h.alchemy.length = 0;
  h.magic = {
    user: { isLoggedIn: async () => true, getInfo: async () => ({ publicAddress: key.address }) },
    smartAccount: { sendTransaction: async (x: unknown) => { h.alchemy.push(x); throw new Error("alchemy not used here"); } },
    rpcProvider: { request: async ({ method, params }: { method: string; params: [Hex, Address] }) => {
      expect(method).toBe("personal_sign"); expect(params[1].toLowerCase()).toBe(key.address.toLowerCase());
      return key.signMessage({ message: { raw: params[0] } });
    } },
    wallet: { sign7702Authorization: async ({ contractAddress, chainId, nonce }: { contractAddress: Address; chainId: number; nonce: number }) => {
      const a = await key.signAuthorization({ contractAddress, chainId, nonce });
      return { contractAddress, chainId, nonce, r: a.r, s: a.s, v: a.yParity! + 27 };
    } },
  };
}
/** What useSponsoredWrite does for an email wallet. */
async function tap(key: PrivateKeyAccount, steps: WriteParams[], connector = "magic"): Promise<Hex> {
  const calls = steps.map(toCall);
  const done = await settleEarlier(key.address, calls);
  if (done) return done;
  expect(await policyAllows(key.address, calls)).toBe(true);
  return sendSponsored(key.address, calls, () => pub.simulateContract({ ...steps[0], account: key.address } as never), connector);
}

const sendG = (to: Address, n = 3n): WriteParams => ({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [to, n * G] });
const approve = (n: bigint): WriteParams => ({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [GOOD_DROPS_ADDRESS, n * G] });
const hide = async (n = 5n): Promise<WriteParams> => ({ address: GOOD_DROPS_ADDRESS, abi: GD, functionName: "createDrop", args: [6_524_400, 3_379_200, n * G, Number((await now()) + 7200n), "by the gate"] });
async function someoneHides(): Promise<bigint> {
  await as(funder, { address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [GOOD_DROPS_ADDRESS, 7n * G] });
  return dropsIn((await as(funder, { ...(await hide(7n)) })).logs)[0];
}
async function claim(who: Address, id: bigint): Promise<WriteParams> {
  const deadline = (await now()) + 90n;
  return { address: GOOD_DROPS_ADDRESS, abi: GD, functionName: "claimWithProof", args: [id, deadline, await signClaimProof(signerKey, id, who, deadline)] };
}

// ── Talking to the server directly, as an attacker would ─────────────────────
const post = async (body: unknown, headers: Record<string, string> = {}): Promise<GasAnswer> => {
  const r = await POST(new NextRequest("https://www.gooddrops.xyz/api/gas/send", {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { host: "www.gooddrops.xyz", "x-forwarded-for": "1.2.3.4", ...headers },
  }));
  return r.json();
};
const code = (a: GasAnswer) => (a.status === "refused" ? a.code : a.status);
async function signed(key: PrivateKeyAccount, steps: WriteParams[], o: Partial<SignedOp> = {}, by = key): Promise<SignedOp> {
  const op = {
    sender: key.address, callGas: 900_000n, verificationGas: 120_000n,
    nonce: await pub.readContract({ address: ENTRY_POINT, abi: ENTRY_POINT_ABI, functionName: "getNonce", args: [key.address, 1n] }),
    callData: encodeCalls(steps.map(toCall).map((c) => ({ target: c.to, value: c.value ?? 0n, data: c.data }))), ...o,
  };
  return { ...op, signature: concatHex(["0xff00", await by.signMessage({ message: { raw: opHash(op) } })]) };
}

/** Real Celo, reads only: finding people is far quicker there than through the fork. */
const live = createPublicClient({ chain: celo, transport: custom({
  request: async ({ method, params }) => {
    if (!["eth_call", "eth_getLogs", "eth_blockNumber", "eth_chainId"].includes(method)) throw new Error(`read only: ${method}`);
    const r = await fetch(process.env.FORK_UPSTREAM ?? "https://forno.celo.org", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = (await r.json()) as { result?: unknown; error?: { message: string } };
    if (j.error) throw new Error(j.error.message);
    return j.result;
  },
}) });

beforeAll(async () => {
  const head = await live.getBlockNumber();
  const seen = new Set<Address>();
  for (let i = 0n; i < 40n && seen.size < 400; i++) {
    const logs = await live.getContractEvents({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, eventName: "DropClaimed", fromBlock: head - (i + 1n) * 4000n, toBlock: head - i * 4000n - 1n });
    for (const l of logs) { const a = l.args as { claimer: Address; dropper: Address }; seen.add(a.claimer); seen.add(a.dropper); }
  }
  const people = [...seen];
  const all = await live.multicall({ allowFailure: false, batchSize: 4096, contracts: people.flatMap((a) => [
    { address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [a] },
    { address: ID, abi: IDENTITY_LINK_ABI, functionName: "getWhitelistedRoot", args: [a] },
    { address: ID, abi: IDENTITY_LINK_ABI, functionName: "connectedAccounts", args: [a] },
  ] as never[]) }) as unknown[];
  people.forEach((a, i) => {
    const [bal, root, link] = all.slice(i * 3, i * 3 + 3) as [bigint, string, string];
    if (!funder && bal >= 10_000n * G) funder = a;
    else if (root.toLowerCase() === a.toLowerCase() && /^0x0+$/.test(link)) roots.push(a);
  });
  if (!funder || roots.length < 32) throw new Error(`not enough recent players: ${roots.length}, funder ${!!funder}`);

  // The app's own requests go to the real route; anything else fails loudly.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(h.RPC)) return real(input, init);
    if (url.startsWith("/api/gas/send")) return net.app(url, init);
    throw new Error(`blocked request to ${url}`);
  });
  const bag = new Map<string, string>();
  const storage = { getItem: (k: string) => bag.get(k) ?? null, setItem: (k: string, v: string) => void bag.set(k, v), removeItem: (k: string) => void bag.delete(k) };
  vi.stubGlobal("window", { location: { pathname: "/", origin: "https://www.gooddrops.xyz" } });
  vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage);

  const owner = await pub.readContract({ address: GOOD_DROPS_ADDRESS, abi: parseAbi(["function owner() view returns (address)"]), functionName: "owner" });
  await as(owner, { address: GOOD_DROPS_ADDRESS, abi: parseAbi(["function setGpsSigner(address)"]), functionName: "setGpsSigner", args: [privateKeyToAccount(signerKey).address] });
});
afterAll(() => redis.close());

/** The road between the browser and our server; tests can block it. */
const net = {
  app: async (url: string, init?: RequestInit): Promise<Response> => reach(url, init),
};
const reach = (url: string, init?: RequestInit): Promise<Response> => {
  const req = new NextRequest(`https://www.gooddrops.xyz${url}`, { method: init?.method, body: init?.body as string, headers: { host: "www.gooddrops.xyz", origin: "https://www.gooddrops.xyz" } });
  return init?.method === "POST" ? POST(req) : GET(req);
};

/** Storage that can be made to fail before doing the work, or after (a lost reply). */
function wireStorage() {
  h.dbDown = null;
  h.db = new Proxy(redis, { get: (t, p: string) => async (...a: unknown[]) => {
    const f = h.dbDown?.(p, String(a[0]));
    if (f === "before") throw new Error("storage down");
    const r = await (t as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[p === "set" && a.length === 2 ? "put" : p](...a);
    if (f === "after") throw new Error("storage reply lost");
    return r;
  } });
}

const DEFAULTS = { ...LIMITS };
const PATIENCE = { ...ownTest.PATIENCE };
/** Give up in seconds, not a minute and a half. */
const impatient = () => Object.assign(ownTest.PATIENCE, { askFor: 1_000, land: 2_000, settle: 2_000 });
beforeEach(async () => {
  await settled();
  h.before = h.after = null; net.app = reach;
  Object.assign(LIMITS, DEFAULTS); Object.assign(ownTest.PATIENCE, PATIENCE);
  await redis.flush(); wireStorage();
  await test.setBalance({ address: gas.address, value: parseEther("50") });
  await saveMode({ mode: "everyone", share: 10, testers: [] });
  vi.stubEnv("GAS_WALLET_PRIVATE_KEY", gasKey);
});

describe("every action we pay for", () => {
  it("an email wallet with no CELO: approve and hide, claim, send, extend, take back, many drops, cash out", async () => {
    const key = await person(); signIn(key);
    const start = await gasTxs();

    const made = await ok(await tap(key, [approve(40n), await hide(5n)]));
    const [mine] = dropsIn(made.logs);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tag = (await verifyTx({ client: pub as any, hash: made.transactionHash })) as any;
    expect(new Set(Array.isArray(tag) ? tag.flatMap((x) => x?.codes ?? []) : tag?.codes)).toEqual(new Set([ATTRIBUTION_CODE]));

    const id = await someoneHides();
    let before = await gBal(key.address);
    await ok(await tap(key, [await claim(key.address, id)]));
    expect((await gBal(key.address)) - before).toBeGreaterThanOrEqual(7n * G);

    const friend = stranger();
    await ok(await tap(key, [sendG(friend)]));
    expect(await gBal(friend)).toBe(3n * G);

    const five = Array.from({ length: 5 }, (_, i) => i);
    const exp = Number((await now()) + 7200n);
    const many = await ok(await tap(key, [{ address: GOOD_DROPS_ADDRESS, abi: GD, functionName: "createManyDrops",
      args: [five.map((i) => 6_524_400 + i), five.map(() => 3_379_200), 1n * G, exp, "five"] }]));
    expect(dropsIn(many.logs)).toHaveLength(5);

    await ok(await tap(key, [{ address: GOOD_DROPS_ADDRESS, abi: GD, functionName: "extendExpiry", args: [mine, Number((await now()) + 9000n)] }]));

    const [payTo, fee] = [stranger(), stranger()];
    const cash = await ok(await tap(key, [
      { address: G_TOKEN_ADDRESS, abi: TRANSFER_AND_CALL_ABI, functionName: "transferAndCall", args: [GOODCASH_ROUTER, 30n * G,
        encodeOrderData({ route: 0, minOut: 10n, deadline: (await now()) + 600n, payTo, payAmount: 10n, ref: pad("0x01") })] },
      sendG(fee, 1n),
    ]));
    expect(cash.logs.some((l) => { try { decodeEventLog({ abi: [CASH_OUT_PAID_EVENT], data: l.data, topics: l.topics }); return true; } catch { return false; } })).toBe(true);
    expect(await gBal(fee)).toBe(1n * G);

    const snap = await test.snapshot();
    await test.increaseTime({ seconds: 3 * 3600 }); await test.mine({ blocks: 1 });
    before = await gBal(key.address);
    await ok(await tap(key, [{ address: GOOD_DROPS_ADDRESS, abi: GD, functionName: "reclaimExpired", args: [mine] }]));
    expect((await gBal(key.address)) - before).toBeGreaterThanOrEqual(5n * G);
    await settled();
    await test.revert({ id: snap });

    expect(await pub.getBalance({ address: key.address })).toBe(0n);
    expect(h.alchemy).toEqual([]);
    expect((await gasTxs()) - start).toBe(6); // the seventh went with the snapshot
    expect(await waiting(db(), gas.address)).toEqual([]);
    expect(await redis.hget(keys.gwStats(sponsorDay()), "ok")).toBe("7");
    expect(await redis.hget(keys.gwStats(sponsorDay()), "spent")).toBe(String(await redis.get(keys.gwBudget(sponsorDay()))));
  });

  it("the budget records what was really spent", async () => {
    const key = await person(); signIn(key);
    const before = await pub.getBalance({ address: gas.address });
    await tap(key, [sendG(stranger())]); await settled();
    expect(Number(await redis.get(keys.gwBudget(sponsorDay())))).toBe(toMicro(before - (await pub.getBalance({ address: gas.address }))));
  });

  it("a brand-new email wallet: first claim in one transaction, then carries on as normal", async () => {
    const key = await person(false); signIn(key);
    const id = await someoneHides();
    const r = await ok(await tap(key, [await claim(key.address, id)]));
    expect((await pub.getTransaction({ hash: r.transactionHash })).type).toBe("eip7702");
    expect((await pub.getCode({ address: key.address }))?.toLowerCase()).toBe(DELEGATED_CODE);
    const friend = stranger();
    const second = await ok(await tap(key, [sendG(friend)]));
    expect((await pub.getTransaction({ hash: second.transactionHash })).type).toBe("eip1559");
    expect(await gBal(friend)).toBe(3n * G);
    await settled();
    expect(Number(await redis.get(keys.gwJoin(sponsorDay())))).toBeGreaterThan(0);
  });

  it("a partner's wallet (Continue with Moonshard)", async () => {
    const key = await person(); signIn(key);
    const friend = stranger();
    await ok(await tap(key, [sendG(friend)], "magic-partner"));
    expect(await gBal(friend)).toBe(3n * G);
  });

  it("a Flow State vote for GoodDrops", async () => {
    const key = await person(); signIn(key);
    await giveVotes(test, h.RPC, key.address, 10n);
    const ballot = async () => toBallot(
      await pub.readContract({ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI, functionName: "getVoter", args: [key.address] }),
      await pub.readContract({ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI, functionName: "getVotes", args: [key.address] }));
    const b = await ballot();
    expect(b).toMatchObject({ isVoter: true, available: 10, forUs: 0 });
    await ok(await tap(key, [{ address: FLOW_COUNCIL, abi: FLOW_COUNCIL_ABI as unknown as Abi, functionName: "vote", args: [ballotFor(b)] }]));
    expect(await ballot()).toMatchObject({ available: 0, forUs: 10 });
  });
});

describe("attacks", () => {
  let key: PrivateKeyAccount;
  let start: number;
  beforeAll(async () => { key = await person(); });
  beforeEach(async () => { start = await gasTxs(); });
  const nothingSent = async () => { await settled(); expect(await gasTxs()).toBe(start); expect(await waiting(db(), gas.address)).toEqual([]); };

  it("the same request again, 20 times at once: runs once, everyone gets the same answer", async () => {
    const friend = stranger();
    const body = { op: toWire(await signed(key, [sendG(friend)])) };
    const all = await Promise.all(Array.from({ length: 20 }, () => post(body)));
    const hashes = new Set(all.flatMap((a) => (a.status === "sent" ? [a.hash] : [])));
    expect(hashes.size).toBe(1);
    expect(all.every((a) => a.status === "sent" || a.status === "pending")).toBe(true);
    expect(await post(body)).toEqual({ status: "sent", hash: [...hashes][0] });
    expect(await gBal(friend)).toBe(3n * G);
    await settled();
    expect(await gasTxs()).toBe(start + 1);
    expect(await redis.get(keys.sponsorDay(sponsorDay()))).toBe("1");
  });

  it("the same request replayed after we've forgotten it", async () => {
    const body = { op: toWire(await signed(key, [sendG(stranger())])) };
    expect((await post(body)).status).toBe("sent"); await settled();
    await redis.flush(); await saveMode({ mode: "everyone", share: 1, testers: [] });
    start = await gasTxs();
    expect(code(await post(body))).toBe("stale");
    await nothingSent();
  });

  it("anything changed after signing, or signed by someone else", async () => {
    const op = await signed(key, [sendG(stranger())]);
    const w = toWire(op);
    const evil = stranger();
    const other = toWire(await signed(key, [sendG(evil, 100n)]));
    for (const bad of [
      { ...w, callData: other.callData }, { ...w, callGas: "0x30d40" }, { ...w, verificationGas: "0x2bf20" }, { ...w, sender: evil }, { ...w, nonce: "0x10000000000000063" },
      toWire(await signed(key, [sendG(evil)], {}, privateKeyToAccount(generatePrivateKey()))),
    ]) expect(code(await post({ op: bad }))).toBe("bad_request");
    await nothingSent();
  });

  it("things we don't pay for: other contracts, moving CELO, hidden data, too much gas, odd nonces or signatures", async () => {
    const evil = stranger();
    const raw = (target: Address, data: Hex, value = 0n) => ({ callData: encodeCalls([{ target, value, data }]) });
    const s = [sendG(evil)];
    const good = await signed(key, s);
    const bads = [
      await signed(key, s, raw(evil, "0x")),
      await signed(key, s, raw(G_TOKEN_ADDRESS, encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [evil, 1n] }))),
      await signed(key, s, raw(G_TOKEN_ADDRESS, encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [evil, 1n] }), 1n)),
      await signed(key, s, raw(GOOD_DROPS_ADDRESS, encodeFunctionData({ abi: parseAbi(["function setGpsSigner(address)"]), args: [evil] }))),
      await signed(key, s, { callData: `${good.callData}00` as Hex }),
      await signed(key, s, { callGas: 10_000_000n }), await signed(key, s, { callGas: 0n }),
      await signed(key, s, { verificationGas: 5_000_000n }), await signed(key, s, { verificationGas: 1n }),
      await signed(key, s, { nonce: 5n }), await signed(key, s, { nonce: (3n << 64n) + 1n }),
      { ...good, signature: `0x${"00".repeat(65)}` as Hex }, { ...good, signature: concatHex([good.signature, "0x00"]) },
    ];
    for (const b of bads) expect(code(await post({ op: toWire(b) }))).toBe("bad_request");
    for (const junk of ["", "null", "[]", "{", "{}", JSON.stringify({ op: 5 }), "x".repeat(60_000)]) expect(code(await post(junk))).toBe("bad_request");
    await nothingSent();
  });

  it("another website asking", async () => {
    expect(code(await post({ op: toWire(await signed(key, [sendG(stranger())])) }, { origin: "https://evil.example" }))).toBe("bad_request");
    await nothingSent();
  });

  it("someone who isn't verified", async () => {
    const anon = privateKeyToAccount(generatePrivateKey());
    await test.setCode({ address: anon.address, bytecode: DELEGATED_CODE });
    await as(funder, { address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [anon.address, 5n * G] });
    expect(code(await post({ op: toWire(await signed(anon, [sendG(stranger())])) }))).toBe("unverified");
    await nothingSent();
  });

  it("a paused player sending or hiding G$", async () => {
    const store = h.db as Record<string, unknown>;
    h.db = new Proxy(store, { get: (t, p: string) => (p === "sismember" ? async () => 1 : t[p]) });
    const k = await person();
    expect(code(await post({ op: toWire(await signed(k, [sendG(stranger())])) }))).toBe("paused");
    expect(code(await post({ op: toWire(await signed(k, [approve(5n), await hide(5n)])) }))).toBe("paused");
    await nothingSent();
  });

  it("a wallet pointed at a different account contract", async () => {
    const k = await person(); await test.setCode({ address: k.address, bytecode: concatHex(["0xef0100", G_TOKEN_ADDRESS]) });
    expect(code(await post({ op: toWire(await signed(k, [sendG(stranger())])) }))).toBe("unavailable");
    await nothingSent();
  });

  it("a new wallet's permission that's missing, for another contract or chain, signed by someone else, or with an old nonce", async () => {
    const k = await person(false);
    const op = toWire(await signed(k, [sendG(stranger())]));
    const auth = async (o: { contractAddress?: Address; chainId?: number; nonce?: number } = {}, by = k) => {
      const a = await by.signAuthorization({ contractAddress: ACCOUNT_IMPL, chainId: CELO_CHAIN_ID, nonce: 0, ...o });
      return { address: a.address, chainId: a.chainId, nonce: a.nonce, r: a.r, s: a.s, yParity: a.yParity };
    };
    expect(code(await post({ op, auth: await auth({ contractAddress: G_TOKEN_ADDRESS }) }))).toBe("bad_request");
    expect(code(await post({ op, auth: await auth({ chainId: 0 }) }))).toBe("bad_request");
    expect(code(await post({ op, auth: await auth({}, key) }))).toBe("bad_request");
    const good = await auth();
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    expect(code(await post({ op, auth: { ...good, s: pad(`0x${(N - BigInt(good.s)).toString(16)}`), yParity: good.yParity ? 0 : 1 } }))).toBe("bad_request");
    expect(code(await post({ op }))).toBe("stale");
    // Refused for good, so the app signs a fresh one.
    const fresh = toWire(await signed(k, [sendG(stranger())]));
    expect(code(await post({ op: fresh, auth: await auth({ nonce: 1 }) }))).toBe("stale");
    await nothingSent();
  });

  it("a drop someone already claimed costs us nothing and says why", async () => {
    const id = await someoneHides();
    const other = await person(); signIn(other);
    await tap(other, [await claim(other.address, id)]); await settled(); start = await gasTxs();
    signIn(key);
    await expect(tap(key, [await claim(key.address, id)])).rejects.toThrow(/AlreadyClaimed|DropInactive/);
    expect(code(await post({ op: toWire(await signed(key, [await claim(key.address, id)])) }))).toBe("reverted");
    await nothingSent();
  });

  it("limits: the person's day, the CELO budget, new wallets' own budget, the price, an empty gas wallet", async () => {
    // The fork's price sinks towards nothing as blocks pass; start from a normal day's.
    await test.setNextBlockBaseFeePerGas({ baseFeePerGas: 200_000_000_000n }); await test.mine({ blocks: 1 });
    const op = async () => ({ op: toWire(await signed(key, [sendG(stranger())])) });
    const root = (await pub.readContract({ address: ID, abi: IDENTITY_LINK_ABI, functionName: "getWhitelistedRoot", args: [key.address] })) as string;
    await redis.put(keys.sponsorWho(root, sponsorDay()), "40");
    expect(code(await post(await op()))).toBe("limit");
    await redis.del(keys.sponsorWho(root, sponsorDay()));

    await redis.put(keys.gwBudget(sponsorDay()), String(LIMITS.dailyCelo * MICRO - 1000));
    expect(code(await post(await op()))).toBe("unavailable");
    await redis.del(keys.gwBudget(sponsorDay()));

    const fresh = await person(false); signIn(fresh);
    LIMITS.dailyJoinCelo = 0.001;
    await expect(tap(fresh, [sendG(stranger())])).rejects.toBeInstanceOf(SponsorUnavailableError);

    LIMITS.maxBaseFeeGwei = 1;
    expect(code(await post(await op()))).toBe("unavailable");
    Object.assign(LIMITS, DEFAULTS);

    await test.setBalance({ address: gas.address, value: parseEther("0.01") });
    expect(code(await post(await op()))).toBe("unavailable");
    await nothingSent();
    expect(await redis.get(keys.sponsorDay(sponsorDay())) ?? "0").toBe("0"); // nobody was charged for a refusal
  });

  it("a flood from one connection or one wallet", async () => {
    const bodies = await Promise.all(Array.from({ length: 30 }, (_, i) => signed(key, [sendG(stranger())], { nonce: (1n << 64n) }).then((op) => ({ op: toWire(op), i }))));
    const all = await Promise.all(bodies.map((b) => post(b)));
    expect(all.filter((a) => code(a) === "slow_down").length).toBeGreaterThanOrEqual(10);
  });

  it("the switch: off refuses, testers and share only let theirs in", async () => {
    const op = async () => ({ op: toWire(await signed(key, [sendG(stranger())])) });
    await saveMode({ mode: "off", share: 10, testers: [key.address.toLowerCase()] });
    expect(code(await post(await op()))).toBe("off");
    await saveMode({ mode: "testers", share: 10, testers: [stranger().toLowerCase()] });
    expect(code(await post(await op()))).toBe("off");
    await nothingSent();
    await saveMode({ mode: "testers", share: 10, testers: [key.address.toLowerCase()] });
    expect((await post(await op())).status).toBe("sent");
  });
});

describe("many people at once", () => {
  it("8 people tap together: all land, one each, no gaps", async () => {
    const keysOf = []; for (let i = 0; i < 8; i++) keysOf.push(await person(i % 4 !== 0));
    const friends = keysOf.map(() => stranger());
    const start = await gasTxs();
    const all = await Promise.all(keysOf.map(async (k, i) => {
      const auth = i % 4 ? undefined : await k.signAuthorization({ contractAddress: ACCOUNT_IMPL, chainId: CELO_CHAIN_ID, nonce: 0 });
      return post({ op: toWire(await signed(k, [sendG(friends[i])])), auth: auth && { address: auth.address, chainId: auth.chainId, nonce: auth.nonce, r: auth.r, s: auth.s, yParity: auth.yParity } }, { "x-forwarded-for": `9.9.9.${i}` });
    }));
    expect(all.map(code)).toEqual(Array(8).fill("sent"));
    await settled();
    expect(await Promise.all(friends.map(gBal))).toEqual(Array(8).fill(3n * G));
    expect(await gasTxs()).toBe(start + 8);
    expect(await waiting(db(), gas.address)).toEqual([]);
  });

  it("one person, two different actions with the same nonce at once: only one runs", async () => {
    const key = await person(); const [a, b] = [stranger(), stranger()];
    const r = await Promise.all([signed(key, [sendG(a)]), signed(key, [sendG(b)])].map(async (op) => post({ op: toWire(await op) })));
    expect(r.filter((x) => x.status === "sent")).toHaveLength(1);
    await settled();
    expect((await gBal(a)) + (await gBal(b))).toBe(3n * G);
  });

  it("one person taps two different things quickly: both run, in turn", async () => {
    const key = await person(); signIn(key); const [a, b] = [stranger(), stranger()];
    await Promise.all([tap(key, [sendG(a)]), tap(key, [sendG(b)])]);
    expect([await gBal(a), await gBal(b)]).toEqual([3n * G, 3n * G]);
  });
});

// Each of these breaks one thing at one moment, then checks what the player has.
describe("when things break: never two sends, never two drops", () => {
  let key: PrivateKeyAccount; let friend: Address;
  beforeEach(async () => { key ??= await person(); if ((await gBal(key.address)) < 30n * G) key = await person(); clearPending(key.address); signIn(key); friend = stranger(); });
  const once = async () => { await settled(); expect(await gBal(friend)).toBe(3n * G); };

  it("our reply is lost after sending: the app asks again and gets the same transaction", async () => {
    let lost = 0;
    net.app = async (u, i) => { const r = await reach(u, i); if (i?.method === "POST" && lost++ < 2) throw new TypeError("Failed to fetch"); return r; };
    await ok(await tap(key, [sendG(friend)]));
    await once(); expect(lost).toBe(3); expect(loadPending(key.address)).toBeNull();
  });

  it("the server is unreachable the whole time: nothing is sent, the player is told, and the next tap settles it first", async () => {
    impatient();
    net.app = async (u, i) => { if (i?.method === "POST") throw new TypeError("Failed to fetch"); return reach(u, i); };
    await expect(tap(key, [sendG(friend)])).rejects.toThrow(/taking longer than usual/);
    expect(await gBal(friend)).toBe(0n);
    expect(loadPending(key.address)).not.toBeNull();
    // Still unreachable: no other way of sending is tried either.
    await expect(tap(key, [sendG(friend)])).rejects.toThrow(/still going through/);
    expect(h.alchemy).toEqual([]);
    net.app = reach; Object.assign(ownTest.PATIENCE, PATIENCE);
    await ok(await tap(key, [sendG(friend)]));
    await once();
  });

  it("it was sent but the player never heard: the same tap again returns the first one", async () => {
    impatient();
    // The server gets every request; none of its answers, and nothing from the chain, get back.
    net.app = async (u, i) => { const r = await reach(u, i); if (i?.method === "POST") throw new TypeError("Failed to fetch"); return r; };
    h.before = (_u, r) => { if (r.method === "eth_getLogs") throw new Error("node down"); };
    await expect(tap(key, [sendG(friend)])).rejects.toThrow(/taking longer than usual/);
    h.before = null; net.app = reach; Object.assign(ownTest.PATIENCE, PATIENCE);
    const sentBefore = await gasTxs();
    await ok(await tap(key, [sendG(friend)]));
    expect(await gasTxs()).toBe(sentBefore);
    await once();
  });

  it("…and a different tap is held back once, with the truth", async () => {
    impatient();
    net.app = async (u, i) => { const r = await reach(u, i); if (i?.method === "POST") throw new TypeError("Failed to fetch"); return r; };
    h.before = (_u, r) => { if (r.method === "eth_getLogs") throw new Error("node down"); };
    await expect(tap(key, [approve(6n), await hide(5n)])).rejects.toThrow(/taking longer than usual/);
    h.before = null; net.app = reach; Object.assign(ownTest.PATIENCE, PATIENCE);
    const drops = async () => pub.readContract({ address: GOOD_DROPS_ADDRESS, abi: parseAbi(["function dropCount() view returns (uint256)"]), functionName: "dropCount" });
    const n = await drops();
    await expect(tap(key, [approve(6n), await hide(5n)])).rejects.toThrow(/went through after all/);
    expect(await drops()).toBe(n);
  });

  it("the node takes our transaction but its answer is lost", async () => {
    let hits = 0;
    h.after = (_u, r) => { if (r.method === "eth_sendRawTransaction" && hits++ === 0) throw new Error("socket hang up"); };
    await ok(await tap(key, [sendG(friend)]));
    await once(); expect(hits).toBeGreaterThanOrEqual(1);
  });

  it("both nodes are down when we send: it's on record, and healing sends it", async () => {
    h.before = (_u, r) => { if (r.method === "eth_sendRawTransaction") throw new Error("connection refused"); };
    const a = await post({ op: toWire(await signed(key, [sendG(friend)])) });
    expect(a.status).toBe("sent");
    expect(await gBal(friend)).toBe(0n);
    h.before = null;
    await settled(); // follow() waits, then heals
    await once();
    expect(await waiting(db(), gas.address)).toEqual([]);
  });

  it("the first node is down for everything: the second carries it", async () => {
    let down = 0;
    h.before = (u) => { if (u === "https://celo-rpc.publicnode.com") { down++; throw new Error("503"); } };
    const a = await post({ op: toWire(await signed(key, [sendG(friend)])) });
    expect(a.status).toBe("sent"); h.before = null;
    await once(); expect(down).toBeGreaterThan(0);
  });

  it("all nodes are down: nothing is sent, and the app moves on to the other way", async () => {
    h.before = (u, r) => { if (u.includes("publicnode") || (u.includes("forno") && r.method === "eth_getBalance")) throw new Error("503"); };
    expect(code(await post({ op: toWire(await signed(key, [sendG(friend)])) }))).toBe("unavailable");
    h.before = null; await settled();
    expect(await gBal(friend)).toBe(0n);
  });

  it("the nodes refuse it (not enough CELO at the last moment): taken back, nothing counted, the next one works", async () => {
    const start = await nextNonce(db(), gas.address);
    let refuse = true;
    h.before = (_u, r) => { if (refuse && r.method === "eth_sendRawTransaction") throw new Error("insufficient funds for gas * price + value"); };
    expect(code(await post({ op: toWire(await signed(key, [sendG(friend)])) }))).toBe("unavailable");
    refuse = false;
    expect(await redis.get(keys.sponsorDay(sponsorDay()))).toBe("0");
    expect(await waiting(db(), gas.address)).toEqual([]);
    expect(await nextNonce(db(), gas.address)).toBeGreaterThanOrEqual(start);
    await ok(await tap(key, [sendG(friend)])); await once();
  });

  it("storage is down: refused, nothing sent", async () => {
    const start = await gasTxs();
    const body = { op: toWire(await signed(key, [sendG(friend)])) };
    h.dbDown = () => "before";
    expect(code(await post(body))).toBe("unavailable");
    expect((await (await reach(`/api/gas/send?address=${key.address}`)).json()).on).toBe(false);
    h.dbDown = null; await settled();
    expect(await gasTxs()).toBe(start);
  });

  it("storage fails at every single step in turn, before or after doing the work: at most one send, then it recovers", async () => {
    LIMITS.tryPerMinute = 1_000;
    for (const when of ["before", "after"] as const) for (let step = 0; step < 9; step++) {
      const to = stranger();
      let body = { op: toWire(await signed(key, [sendG(to, 1n)])) };
      let n = 0;
      h.dbDown = () => (n++ === step ? when : null);
      const first = await post(body);
      h.dbDown = null;
      await settled();
      // Ask again, as the app would, until it's settled one way or the other.
      let a = first;
      for (let i = 0; i < 3 && a.status !== "sent"; i++) {
        if (a.status === "pending") await redisForgetLease(body.op);
        // A binding "no" can never run, so the app may safely sign a fresh one.
        if (a.status === "refused" && a.final) {
          expect(code(await post(body))).toBe("cancelled");
          body = { op: toWire(await signed(key, [sendG(to, 1n)], { callGas: 900_001n + BigInt(i) })) };
        }
        a = await post(body);
      }
      expect(code(a), `${when} ${step} (first: ${code(first)})`).toBe("sent");
      await settled(); await heal(db(), gas);
      expect(await gBal(to), `${when} ${step}`).toBe(1n * G);
    }
  });
  /** Let a crashed ask's lease run out without waiting for it. */
  async function redisForgetLease(op: ReturnType<typeof toWire>) {
    const id = opHash({ sender: op.sender as Address, nonce: BigInt(op.nonce), callData: op.callData as Hex, callGas: BigInt(op.callGas), verificationGas: BigInt(op.verificationGas) });
    const k = keys.gwOp(id); const v = await redis.get(k);
    if (typeof v === "string") { const r = JSON.parse(v); if (r.st === "lease") await redis.put(k, JSON.stringify({ ...r, till: 0 })); }
  }

  it("a transaction is lost and others are stuck behind it: the queue is put right", async () => {
    const k2 = await person(); const f2 = stranger();
    // Block only the first broadcast; the second waits behind it for its turn.
    let drop = true;
    h.before = (_u, r) => { if (drop && r.method === "eth_sendRawTransaction") throw new Error("connection reset"); };
    const [a] = [await post({ op: toWire(await signed(key, [sendG(friend)])) })];
    drop = false;
    const b = await post({ op: toWire(await signed(k2, [sendG(f2)])) });
    expect([a.status, b.status]).toEqual(["sent", "sent"]);
    expect([await gBal(friend), await gBal(f2)]).toEqual([0n, 0n]);
    await settled();
    expect([await gBal(friend), await gBal(f2)]).toEqual([3n * G, 3n * G]);
    expect(await waiting(db(), gas.address)).toEqual([]);
  });

  it("a request too old to be wanted is replaced by an empty transaction, not run late", async () => {
    h.before = (_u, r) => { if (r.method === "eth_sendRawTransaction") throw new Error("connection reset"); };
    const body = { op: toWire(await signed(key, [sendG(friend)])) };
    await post(body); h.later.length = 0;
    const k = keys.gwOut(gas.address);
    const [[nonce, v]] = Object.entries((await redis.hgetall(k))!);
    const old = { ...JSON.parse(v as string), at: Date.now() - 6 * 60_000 };
    await redis.eval("redis.call('HSET', KEYS[1], ARGV[1], ARGV[2]) return cjson.encode({s='ok'})", [k], [nonce, JSON.stringify(old)]);
    h.before = null;
    await heal(db(), gas); await heal(db(), gas); await settled();
    expect(await gBal(friend)).toBe(0n);
    expect(await waiting(db(), gas.address)).toEqual([]);
    expect(await redis.hget(keys.gwStats(sponsorDay()), "empty")).toBe("1");
    expect(code(await post(body))).toBe("cancelled"); // so the app knows the way is clear
  });

  it("the page is closed just after sending: the next, different tap is told, and nothing is done twice", async () => {
    // The page dies while waiting: the request is on its way, but nothing more happens here.
    let gone!: () => void; const closed = new Promise<void>((r) => { gone = r; });
    net.app = async (u, i) => { const r = await reach(u, i); if (i?.method !== "POST") return r; gone(); return new Promise(() => {}); };
    void tap(key, [sendG(friend)]).catch(() => {});
    await closed; await settled();
    expect(await gBal(friend)).toBe(3n * G);
    net.app = reach; ownTest.reset(); switchTest.reset(); // the page opens again
    const other = stranger();
    await expect(tap(key, [sendG(other)])).rejects.toThrow(/went through after all/);
    expect(await gBal(other)).toBe(0n);
    await ok(await tap(key, [sendG(other)])); // said once, then the way is clear
    expect([await gBal(friend), await gBal(other)]).toEqual([3n * G, 3n * G]);
  });

  it("our server dies between recording and sending: just asking again sends it, once", async () => {
    const body = { op: toWire(await signed(key, [sendG(friend)])) };
    h.before = (_u, r) => { if (r.method === "eth_sendRawTransaction") throw new Error("connection reset"); };
    expect((await post(body)).status).toBe("sent");
    h.later.length = 0; // everything it meant to do afterwards is lost
    h.before = null;
    expect(await gBal(friend)).toBe(0n);
    const at = Date.now();
    expect((await post(body)).status).toBe("sent");
    for (let i = 0; i < 50 && !(await gBal(friend)); i++) await new Promise((r) => setTimeout(r, 100));
    expect(Date.now() - at).toBeLessThan(8_000); // not left for heal's 12 seconds
    await once();
  });

  it("our transaction fails because someone else ran the same request: found, not repeated", async () => {
    const op = await signed(key, [sendG(friend)]);
    // A stranger hands the signed request to the EntryPoint first; ours then fails (AA25).
    await test.setBalance({ address: funder, value: parseEther("10") });
    let raced = false;
    h.before = async (_u, r) => {
      if (r.method !== "eth_sendRawTransaction" || raced) return;
      raced = true;
      const { handleOpsData } = await import("@/lib/gas/op");
      const w = createWalletClient({ account: funder, chain: celo, transport: rpc() });
      await test.impersonateAccount({ address: funder });
      await pub.waitForTransactionReceipt({ hash: await w.sendTransaction({ to: ENTRY_POINT, data: handleOpsData(op, funder), gas: 2_000_000n }) });
      await test.stopImpersonatingAccount({ address: funder });
    };
    await post({ op: toWire(op) }); h.before = null;
    await once();
    expect(code(await post({ op: toWire(op) }))).toBe("sent"); // same answer; the app then finds the one that ran
    expect(await waiting(db(), gas.address)).toEqual([]);
  });

  it("the same payment again much later is a new one: never answered with the old receipt", async () => {
    let gone!: () => void; const closed = new Promise<void>((r) => { gone = r; });
    net.app = async (u, i) => { const r = await reach(u, i); if (i?.method !== "POST") return r; gone(); return new Promise(() => {}); };
    void tap(key, [sendG(friend)]).catch(() => {});
    await closed; await settled();
    net.app = reach; ownTest.reset(); switchTest.reset();
    savePending(key.address, { ...loadPending(key.address)!, at: Date.now() - 3 * 3600_000 });
    await expect(tap(key, [sendG(friend)])).rejects.toThrow(/went through after all/);
    expect(await gBal(friend)).toBe(3n * G);
    await ok(await tap(key, [sendG(friend)])); // told once; now they really mean it
    expect(await gBal(friend)).toBe(6n * G);
  });

  it("asked about again when it's too old: closed off within seconds, never run late", async () => {
    h.before = (_u, r) => { if (r.method === "eth_sendRawTransaction") throw new Error("connection reset"); };
    const body = { op: toWire(await signed(key, [sendG(friend)])) };
    await post(body); h.later.length = 0;
    const k = keys.gwOut(gas.address);
    const [[nonce, v]] = Object.entries((await redis.hgetall(k))!);
    await redis.eval("redis.call('HSET', KEYS[1], ARGV[1], ARGV[2]) return cjson.encode({s='ok'})", [k], [nonce, JSON.stringify({ ...JSON.parse(v as string), at: Date.now() - 6 * 60_000 })]);
    h.before = null;
    expect((await post({ ...body, cancel: true })).status).toBe("sent"); // too late to promise anything yet
    await settled();
    expect(code(await post({ ...body, cancel: true }))).toBe("cancelled");
    expect(await gBal(friend)).toBe(0n);
  });

  it("someone else ran the same request but its receipt can't be read: told to check, never that it failed", async () => {
    impatient();
    await test.setBalance({ address: funder, value: parseEther("10") });
    let theirs: Hex | null = null;
    h.before = async (_u, r) => {
      if (theirs && r.method === "eth_getTransactionReceipt" && r.params?.[0] === theirs) throw new Error("node down");
      if (r.method !== "eth_sendRawTransaction" || theirs) return;
      theirs = "0x";
      const { handleOpsData } = await import("@/lib/gas/op");
      const op = loadPending(key.address)!.op;
      const full = { sender: op.sender as Address, nonce: BigInt(op.nonce), callData: op.callData as Hex, callGas: BigInt(op.callGas), verificationGas: BigInt(op.verificationGas), signature: op.signature as Hex };
      await test.impersonateAccount({ address: funder });
      const hash = await createWalletClient({ account: funder, chain: celo, transport: rpc() }).sendTransaction({ to: ENTRY_POINT, data: handleOpsData(full, funder), gas: 2_000_000n });
      await pub.waitForTransactionReceipt({ hash }); theirs = hash;
      await test.stopImpersonatingAccount({ address: funder });
    };
    await expect(tap(key, [sendG(friend)])).rejects.toThrow(/taking longer than usual/);
    expect(loadPending(key.address)).not.toBeNull();
    h.before = null; Object.assign(ownTest.PATIENCE, PATIENCE);
    await ok(await tap(key, [sendG(friend)])); // the retry finds it
    await once();
  });

  it("told to slow down on a busy connection: calling off still works", async () => {
    LIMITS.ipPerMinute = 1;
    const other = await person();
    await post({ op: toWire(await signed(other, [sendG(stranger())])) });
    const body = { op: toWire(await signed(key, [sendG(friend)])) };
    expect(code(await post(body))).toBe("slow_down");
    for (let i = 0; i < 5; i++) expect(code(await post({ ...body, cancel: true }))).toBe("cancelled");
  });

  it("one person can't use up everyone's CELO", async () => {
    LIMITS.personCelo = 0.000_01;
    // "unavailable", not "limit": Alchemy doesn't share this cap, so it's still asked.
    expect(code(await post({ op: toWire(await signed(key, [sendG(friend)])) }))).toBe("unavailable");
    await settled();
    expect(Number(await redis.get(keys.gwBudget(sponsorDay())) ?? 0)).toBe(0);
  });

  it("our server says no: Alchemy is asked instead, exactly once", async () => {
    await test.setBalance({ address: gas.address, value: 0n });
    (h.magic.smartAccount as { sendTransaction: unknown }).sendTransaction = async (x: unknown) => { h.alchemy.push(x); throw new Error("policy limit reached"); };
    await expect(tap(key, [sendG(friend)])).rejects.toBeInstanceOf(SponsorUnavailableError);
    expect(h.alchemy).toHaveLength(1);
    expect(loadPending(key.address)).toBeNull();
  });

  it("Magic signs differently than expected: nothing leaves the browser", async () => {
    let posts = 0; net.app = async (u, i) => { if (i?.method === "POST") posts++; return reach(u, i); };
    // A wallet that signs the hash as text instead of bytes.
    (h.magic.rpcProvider as { request: unknown }).request = ({ params }: { params: [Hex] }) => key.signMessage({ message: params[0] });
    await expect(tap(key, [sendG(friend)])).rejects.toBeInstanceOf(SponsorUnavailableError);
    expect(posts).toBe(0); expect(await gBal(friend)).toBe(0n);
  });
});
