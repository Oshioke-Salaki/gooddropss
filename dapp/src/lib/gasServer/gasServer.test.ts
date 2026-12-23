// The gas server's rules that need no chain: what it accepts, how it reads the
// nodes' answers, and its settings. The money path itself is proven on a copy of
// Celo in e2e-chain/gasServer.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BaseError, concatHex, encodeFunctionData, encodeAbiParameters, pad, parseAbi, type Address, type Hex, type TransactionReceipt } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { G_TOKEN_ADDRESS } from "@/lib/contracts";
import { encodeCalls, isPlainNonce, opHash, toWire, type SignedOp } from "@/lib/gas/op";
import { feesFor, gasLimit, readBroadcastError, revertData } from "./chain";
import { gasWallet, isOn, parseMode, toMicro, type Mode } from "./config";
import { resultOf } from "./heal";
import { daysLeft, parseDay } from "./status";
import { check } from "./validate";

const key = privateKeyToAccount(generatePrivateKey());
const friend = "0x00000000000000000000000000000000000000aa" as Address;
const transfer = encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), args: [friend, 5n] });
async function signed(o: Partial<SignedOp> = {}): Promise<SignedOp> {
  const op = { sender: key.address, nonce: 1n << 64n, callGas: 300_000n, verificationGas: 120_000n, callData: encodeCalls([{ target: G_TOKEN_ADDRESS, value: 0n, data: transfer }]), ...o };
  return { ...op, signature: o.signature ?? concatHex(["0xff00", await key.signMessage({ message: { raw: opHash(op) } })]) };
}
const why = async (o: Partial<SignedOp>) => { const r = await check({ op: toWire(await signed(o)) }); return r.ok ? "ok" : r.why; };

describe("what we'll even look at", () => {
  it("a normal signed transfer", async () => {
    const r = await check({ op: toWire(await signed()) });
    expect(r.ok && r.value.kinds).toHaveLength(1);
  });
  it("nothing else", async () => {
    expect(await why({ nonce: 5n })).toBe("nonce_lane");
    expect(await why({ callGas: 0n })).toBe("call_gas");
    expect(await why({ callGas: 3_500_001n })).toBe("call_gas");
    expect(await why({ verificationGas: 200_001n })).toBe("verification_gas");
    expect(await why({ callData: "0x12345678" })).toBe("calls");
    expect(await why({ callData: encodeCalls([{ target: friend, value: 0n, data: transfer }]) })).not.toBe("ok");
    expect(await why({ callData: encodeCalls([{ target: G_TOKEN_ADDRESS, value: 1n, data: transfer }]) })).not.toBe("ok");
    expect(await why({ callData: encodeCalls([]) })).not.toBe("ok");
    expect(await why({ signature: "0x" })).toBe("signature_shape");
    expect(await why({ signature: concatHex(["0xff00", pad("0x01", { size: 65 })]) })).toBe("signer");
    for (const b of [null, undefined, 5, "x", [], {}, { op: null }, { op: { sender: 1 } }]) expect((await check(b)).ok).toBe(false);
  });
  it("only our own lane of nonces", () => {
    expect(isPlainNonce((1n << 64n) + 7n)).toBe(true);
    for (const n of [0n, 7n, 2n << 64n, (1n << 65n) + 1n]) expect(isPlainNonce(n)).toBe(false);
  });
});

describe("reading a node's answer to a broadcast", () => {
  it.each([
    ["already known", "sent"], ["known transaction: 0xab", "sent"],
    ["insufficient funds for gas * price + value: balance 1, tx cost 2", "refused"], ["intrinsic gas too low", "refused"], ["txpool is full", "refused"],
    // These can mean ours is already there, so they never count as a no.
    ["nonce too low: next nonce 5, tx nonce 4", "unknown"], ["replacement transaction underpriced", "unknown"], ["nonce too high", "unknown"],
    ["socket hang up", "unknown"], ["The request took too long to respond.", "unknown"], ["HTTP request failed. Status: 502", "unknown"], ["", "unknown"],
  ])("%s → %s", (message, is) => expect(readBroadcastError(message).is).toBe(is));
});

describe("telling a failed action from a node that didn't answer", () => {
  const wrap = (cause: object) => new BaseError("call failed", { cause: Object.assign(new Error("x"), cause) });
  it("a revert, with or without a reason", () => {
    expect(revertData(wrap({ data: "0x12345678" }))).toBe("0x12345678");
    expect(revertData(wrap({ code: 3, message: "execution reverted" }))).toBe("0x");
  });
  it("anything else isn't a verdict", () => {
    expect(revertData(wrap({ message: "timeout" }))).toBeNull();
    expect(revertData(new Error("execution reverted"))).toBeNull();
  });
});

describe("sums", () => {
  it("the gas limit always leaves the EntryPoint what it insists on, two calls deep", async () => {
    for (const callGas of [1n, 100_000n, 1_200_000n, 3_500_000n]) {
      const op = await signed({ callGas });
      const data = `0x${"ff".repeat(1000)}` as Hex;
      const left = gasLimit(op, data, false) - 21_000n - 40_000n - op.verificationGas;
      expect((((left * 63n) / 64n) * 63n) / 64n).toBeGreaterThan(callGas + 10_000n);
      expect(gasLimit(op, data, true) - gasLimit(op, data, false)).toBe(25_000n);
    }
  });
  it("CELO is never undercounted", () => {
    expect([toMicro(0n), toMicro(1n), toMicro(10n ** 18n), toMicro(10n ** 18n + 1n)]).toEqual([0, 1, 1_000_000, 1_000_001]);
  });
  it("the price we offer covers a doubling", () => expect(feesFor(200n * 10n ** 9n).maxFeePerGas).toBeGreaterThan(400n * 10n ** 9n));
  it("the admin figures", () => {
    const days = [parseDay("2026-12-23", { spent: 9_000_000, ok: "3", "no:limit": 2 }), parseDay("2026-12-22", { spent: "20000000" }), parseDay("2026-12-21", { spent: "10000000" }), parseDay("2026-12-20", null)];
    expect(days[0]).toEqual({ day: "2026-12-23", celo: 9, ok: 3, failed: 0, empty: 0, refused: { limit: 2 } });
    expect(daysLeft(100, days, "2026-12-23")).toBe(6);
    expect(daysLeft(100, [days[0]], "2026-12-23")).toBeNull();
  });
});

describe("the switch", () => {
  const A = "0x1111111111111111111111111111111111111111";
  const m = (o: Partial<Mode>): Mode => ({ mode: "off", share: 10, testers: [], ...o });
  it("off means off, even for testers", () => expect(isOn(m({ testers: [A] }), A)).toBe(false));
  it("testers are in at every other setting", () => {
    for (const mode of ["testers", "share", "everyone"] as const) expect(isOn(m({ mode, share: 1, testers: [A] }), A.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(isOn(m({ mode: "testers" }), A)).toBe(false);
  });
  it("a share is about that share, and only grows", () => {
    const all = Array.from({ length: 2000 }, (_, i) => pad(`0x${(i + 1).toString(16)}`, { size: 20 }));
    const at = (share: number) => all.filter((a) => isOn(m({ mode: "share", share }), a));
    const [ten, half] = [at(10), at(50)];
    expect(ten.length).toBeGreaterThan(140); expect(ten.length).toBeLessThan(260);
    expect(ten.every((a) => half.includes(a))).toBe(true);
  });
  it("only accepts a proper setting", () => {
    expect(parseMode({ mode: "share", share: 500, testers: [` ${A} `, A] })).toEqual({ mode: "share", share: 99, testers: [A] });
    expect(parseMode('{"mode":"off"}')).toEqual({ mode: "off", share: 10, testers: [] });
    for (const bad of [null, "", "nope", {}, { mode: "on" }, { mode: "testers", testers: ["0x12"] }]) expect(parseMode(bad)).toBeNull();
  });
});

describe("the gas wallet", () => {
  beforeEach(() => { vi.unstubAllEnvs(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  it("is refused if its key has another job, or isn't a key", () => {
    const pk = generatePrivateKey();
    vi.stubEnv("GAS_WALLET_PRIVATE_KEY", pk);
    expect(gasWallet()?.address).toBe(privateKeyToAccount(pk).address);
    const other = generatePrivateKey();
    vi.stubEnv("GAS_FAUCET_KEY", other.slice(2)); vi.stubEnv("GAS_WALLET_PRIVATE_KEY", other);
    expect(gasWallet()).toBeNull();
    for (const bad of ["", "hello", "0x12"]) { vi.stubEnv("GAS_WALLET_PRIVATE_KEY", bad); expect(gasWallet()).toBeNull(); }
  });
});

describe("did the player's action work?", () => {
  const EP = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
  const id = pad("0x99");
  const receipt = (success: boolean, hash = id) => ({ to: EP, logs: [{
    address: EP, topics: ["0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f", hash, pad(friend), pad("0x00")],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "bool" }, { type: "uint256" }, { type: "uint256" }], [1n, success, 0n, 5n]),
  }] }) as unknown as TransactionReceipt;
  it("reads the EntryPoint's own word for this very request", () => {
    expect(resultOf(receipt(true), { id })).toBe("ok");
    expect(resultOf(receipt(false), { id })).toBe("failed");
    expect(resultOf(receipt(true, pad("0x01")), { id })).toBe("failed");
    expect(resultOf({ to: friend, logs: [] } as unknown as TransactionReceipt, { id, empty: true })).toBe("empty");
    // An empty one was sent in its place, but the original got in first.
    expect(resultOf(receipt(true), { id, empty: true })).toBe("ok");
  });
});
