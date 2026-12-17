import { describe, it, expect } from "vitest";
import { encodeFunctionData, parseAbi, maxUint256, type Hex } from "viem";
import { classify, decide, innerCalls, isCelo } from "@/lib/sponsorPolicy";
import { ERC20_ABI, GOOD_DROPS_ABI, GOOD_DROPS_ADDRESS, G_TOKEN_ADDRESS } from "@/lib/contracts";
import { FLOW_COUNCIL, FLOW_COUNCIL_ABI, FLOW_RECIPIENT, ballotFor, buildClaimMessage, canGiveMore, toBallot } from "@/lib/flowstate";
import { GOODCASH_ROUTER, TRANSFER_AND_CALL_ABI } from "@/lib/goodcash";
import { tagCalldata } from "@/lib/attribution";

const ACCOUNT = parseAbi([
  "function execute(address target, uint256 value, bytes data)",
  "function executeBatch((address target, uint256 value, bytes data)[] calls)",
]);
const exec = (target: Hex, data: Hex, value = 0n) =>
  encodeFunctionData({ abi: ACCOUNT, functionName: "execute", args: [target, value, data] });
const batch = (calls: { target: Hex; value: bigint; data: Hex }[]) =>
  encodeFunctionData({ abi: ACCOUNT, functionName: "executeBatch", args: [calls] });

const claim = encodeFunctionData({ abi: GOOD_DROPS_ABI, functionName: "claimWithProof", args: [1n, 2n, "0x1234"] });
const create = encodeFunctionData({ abi: GOOD_DROPS_ABI, functionName: "createDrop", args: [1, 2, 10n ** 18n, 3, "hint"] });
const reclaim = encodeFunctionData({ abi: GOOD_DROPS_ABI, functionName: "reclaimExpired", args: [1n] });
const approveDrops = encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [GOOD_DROPS_ADDRESS, maxUint256] });
const approveOther = encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: ["0x000000000000000000000000000000000000bEEF", maxUint256] });
const sendG = encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: ["0x000000000000000000000000000000000000bEEF", 5n] });
const setMax = encodeFunctionData({ abi: GOOD_DROPS_ABI, functionName: "setMaxDropAmount", args: [1n] });

// Real callData from Alchemy's wallet_prepareCalls on Celo (execute to 0x…dEaD).
const REAL_DEAD = "0xb61d27f6000000000000000000000000000000000000000000000000000000000000dead000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000000" as Hex;

describe("innerCalls", () => {
  it("reads execute, executeBatch and the executeUserOp prefix", () => {
    expect(innerCalls(exec(GOOD_DROPS_ADDRESS, claim))).toHaveLength(1);
    expect(innerCalls(batch([{ target: G_TOKEN_ADDRESS, value: 0n, data: approveDrops }, { target: GOOD_DROPS_ADDRESS, value: 0n, data: create }]))).toHaveLength(2);
    expect(innerCalls(`0x8dd7712f${exec(GOOD_DROPS_ADDRESS, claim).slice(2)}` as Hex)?.[0].target.toLowerCase()).toBe(GOOD_DROPS_ADDRESS.toLowerCase());
    expect(innerCalls(REAL_DEAD)?.[0].target.toLowerCase()).toBe("0x000000000000000000000000000000000000dead");
  });
  it("rejects garbage", () => {
    expect(innerCalls(undefined)).toBeNull();
    expect(innerCalls("0x")).toBeNull();
    expect(innerCalls("0xdeadbeef00")).toBeNull();
  });
});

describe("classify", () => {
  const c = (target: Hex, data: Hex, value = 0n) => classify({ target, data, value });
  it("knows every GoodDrops user action", () => {
    expect(c(GOOD_DROPS_ADDRESS, claim)).toBe("claim");
    expect(c(GOOD_DROPS_ADDRESS, create)).toBe("drop");
    expect(c(GOOD_DROPS_ADDRESS, reclaim)).toBe("manage");
    expect(c(G_TOKEN_ADDRESS, approveDrops)).toBe("approve");
    expect(c(G_TOKEN_ADDRESS, sendG)).toBe("transfer");
  });
  it("refuses admin calls, other spenders, other contracts and CELO value", () => {
    expect(c(GOOD_DROPS_ADDRESS, setMax)).toBeNull();
    expect(c(G_TOKEN_ADDRESS, approveOther)).toBeNull();
    expect(c("0x000000000000000000000000000000000000bEEF", claim)).toBeNull();
    expect(c(GOOD_DROPS_ADDRESS, claim, 1n)).toBeNull();
    expect(c(GOOD_DROPS_ADDRESS, "0x12345678")).toBeNull();
  });
});

describe("decide", () => {
  it("lets a verified human claim, drop and send G$", () => {
    expect(decide(exec(GOOD_DROPS_ADDRESS, claim), true)).toEqual({ ok: true, kinds: ["claim"] });
    expect(decide(exec(G_TOKEN_ADDRESS, sendG), true).ok).toBe(true);
  });
  it("lets a verified human drop and manage drops", () => {
    expect(decide(exec(G_TOKEN_ADDRESS, approveDrops), true).ok).toBe(true);
    expect(decide(exec(GOOD_DROPS_ADDRESS, create), true).ok).toBe(true);
    expect(decide(exec(GOOD_DROPS_ADDRESS, reclaim), true).ok).toBe(true);
  });
  it("sponsors nothing for an unverified wallet", () => {
    for (const data of [exec(G_TOKEN_ADDRESS, approveDrops), exec(GOOD_DROPS_ADDRESS, create), exec(GOOD_DROPS_ADDRESS, reclaim), exec(GOOD_DROPS_ADDRESS, claim), exec(G_TOKEN_ADDRESS, sendG)]) {
      expect(decide(data, false)).toEqual({ ok: false, reason: "needs_verification" });
    }
  });
  it("reports a non-GoodDrops call as such even when unverified", () => {
    expect(decide(REAL_DEAD, false)).toEqual({ ok: false, reason: "not_gooddrops" });
  });
  it("rejects a batch if any call is outside GoodDrops", () => {
    expect(decide(batch([
      { target: GOOD_DROPS_ADDRESS, value: 0n, data: claim },
      { target: "0x000000000000000000000000000000000000bEEF", value: 0n, data: "0x" },
    ]), true)).toEqual({ ok: false, reason: "not_gooddrops" });
  });
  it("rejects too many calls and the burn-address test call", () => {
    const five = Array.from({ length: 5 }, () => ({ target: GOOD_DROPS_ADDRESS as Hex, value: 0n, data: reclaim }));
    expect(decide(batch(five), true)).toEqual({ ok: false, reason: "call_count" });
    expect(decide(REAL_DEAD, true)).toEqual({ ok: false, reason: "not_gooddrops" });
  });
});

describe("isCelo", () => {
  it("accepts every encoding of 42220 only", () => {
    expect(isCelo(42220)).toBe(true);
    expect(isCelo("42220")).toBe(true);
    expect(isCelo("0xa4ec")).toBe(true);
    expect(isCelo("0xA4EC")).toBe(true);
    expect(isCelo(1)).toBe(false);
    expect(isCelo("0x1")).toBe(false);
    expect(isCelo(undefined)).toBe(false);
  });
});

describe("Flow State votes", () => {
  const voteFor = (recipient: Hex, amount: bigint) =>
    encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[{ recipient, amount }]] });
  const OTHER = "0x000000000000000000000000000000000000bEEF" as Hex;

  it("covers a vote that sets GoodDrops' points", () => {
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: voteFor(FLOW_RECIPIENT, 10n) })).toBe("vote");
    expect(decide(exec(FLOW_COUNCIL, voteFor(FLOW_RECIPIENT, 10n)), true)).toEqual({ ok: true, kinds: ["vote"] });
  });
  it("refuses votes for anyone else, mixed ballots, value, and other council calls", () => {
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: voteFor(OTHER, 10n) })).toBeNull();
    const mixed = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[{ recipient: FLOW_RECIPIENT, amount: 5n }, { recipient: OTHER, amount: 5n }]] });
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: mixed })).toBeNull();
    const empty = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[]] });
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: empty })).toBeNull();
    expect(classify({ target: FLOW_COUNCIL, value: 1n, data: voteFor(FLOW_RECIPIENT, 10n) })).toBeNull();
    const read = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "getVoter", args: [FLOW_RECIPIENT] });
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: read })).toBeNull();
    // The same vote sent to a different contract is not ours to pay for.
    expect(classify({ target: OTHER, value: 0n, data: voteFor(FLOW_RECIPIENT, 10n) })).toBeNull();
  });
  it("never covers changing other projects' votes, even to zero", () => {
    const move = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[{ recipient: FLOW_RECIPIENT, amount: 10n }, { recipient: OTHER, amount: 0n }]] });
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: move })).toBeNull();
    const zeroOnly = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[{ recipient: OTHER, amount: 0n }]] });
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: zeroOnly })).toBeNull();
    const zeroUs = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[{ recipient: FLOW_RECIPIENT, amount: 0n }]] });
    expect(classify({ target: FLOW_COUNCIL, value: 0n, data: zeroUs })).toBeNull();
  });
  it("still needs a verified person", () => {
    expect(decide(exec(FLOW_COUNCIL, voteFor(FLOW_RECIPIENT, 10n)), false)).toEqual({ ok: false, reason: "needs_verification" });
  });
});

describe("Flow State claim message", () => {
  it("matches Flow State's format exactly", () => {
    expect(buildClaimMessage("0xAbC0000000000000000000000000000000000001", Date.UTC(2026, 10, 19, 12, 0, 5, 678))).toBe(
      "Claim voting rights in this Flow Council.\n\nCouncil: 0x889e0aadaa3f8b28a794ef70da147827c620a590\nChain: 42220\nWallet: 0xabc0000000000000000000000000000000000001\nIssued at: 2026-11-19T12:00:05Z",
    );
  });
  it("works out points for GoodDrops and what's left", () => {
    const b = toBallot({ account: "0x1", votingPower: 10n }, [{ recipient: FLOW_RECIPIENT, amount: 2n }, { recipient: "0x2", amount: 5n }]);
    expect(b).toEqual({ isVoter: true, votingPower: 10, forUs: 2, used: 7, available: 3, others: [{ recipient: "0x2", amount: 5 }] });
    // Every free vote goes to GoodDrops; the other project's 5 stay untouched.
    expect(ballotFor(b)).toEqual([{ recipient: FLOW_RECIPIENT, amount: 5n }]);
    expect(canGiveMore(b)).toBe(true);
    expect(canGiveMore(toBallot({ account: "0x1", votingPower: 10n }, [{ recipient: FLOW_RECIPIENT, amount: 10n }]))).toBe(false);
    expect(canGiveMore(toBallot({ account: "0x0000000000000000000000000000000000000000", votingPower: 0n }, []))).toBe(true);
    // Votes doubled to 20 after giving GoodDrops 10: the next vote gives GoodDrops all 20.
    const doubled = toBallot({ account: "0x1", votingPower: 20n }, [{ recipient: FLOW_RECIPIENT, amount: 10n }]);
    expect(canGiveMore(doubled)).toBe(true);
    expect(ballotFor(doubled)).toEqual([{ recipient: FLOW_RECIPIENT, amount: 20n }]);
    // And 30, 100, whatever they have.
    expect(ballotFor(toBallot({ account: "0x1", votingPower: 100n }, []))).toEqual([{ recipient: FLOW_RECIPIENT, amount: 100n }]);
    expect(toBallot({ account: "0x0000000000000000000000000000000000000000", votingPower: 0n }, []).isVoter).toBe(false);
  });
});

describe("always-on budget approvals", () => {
  it("sponsors an approval to the seeding wallet only when one is configured", async () => {
    const { vi } = await import("vitest");
    const seeder = "0x5eed000000000000000000000000000000000001";
    const data = encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [seeder, 30_000n * 10n ** 18n] });
    // Not configured: refused like any other spender.
    expect(classify({ target: G_TOKEN_ADDRESS, value: 0n, data })).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_AON_SEEDER", seeder);
    vi.resetModules();
    const fresh = await import("@/lib/sponsorPolicy");
    expect(fresh.classify({ target: G_TOKEN_ADDRESS, value: 0n, data })).toBe("approve");
    expect(fresh.classify({ target: G_TOKEN_ADDRESS, value: 0n, data: approveOther })).toBeNull();
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

describe("calls carrying our attribution tag", () => {
  const stranger = "0x000000000000000000000000000000000000dEaD" as const;
  const vote = encodeFunctionData({ abi: FLOW_COUNCIL_ABI, functionName: "vote", args: [[{ recipient: FLOW_RECIPIENT, amount: 10n }]] });
  const cashout = encodeFunctionData({ abi: TRANSFER_AND_CALL_ABI, functionName: "transferAndCall", args: [GOODCASH_ROUTER, 5n, "0x1234"] });
  const strayCashout = encodeFunctionData({ abi: TRANSFER_AND_CALL_ABI, functionName: "transferAndCall", args: [stranger, 5n, "0x1234"] });

  it.each([
    ["claim", GOOD_DROPS_ADDRESS, claim, "claim"],
    ["drop", GOOD_DROPS_ADDRESS, create, "drop"],
    ["take back", GOOD_DROPS_ADDRESS, reclaim, "manage"],
    ["approve", G_TOKEN_ADDRESS, approveDrops, "approve"],
    ["send G$", G_TOKEN_ADDRESS, sendG, "transfer"],
    ["vote", FLOW_COUNCIL, vote, "vote"],
    ["cash out", G_TOKEN_ADDRESS, cashout, "cashout"],
  ] as const)("%s is approved exactly as without it", (_n, target, data, kind) => {
    expect(decide(exec(target, data), true)).toEqual({ ok: true, kinds: [kind] });
    expect(decide(exec(target, tagCalldata(data)), true)).toEqual({ ok: true, kinds: [kind] });
  });

  it("works in a batch", () => {
    const calls = [cashout, sendG].map((data) => ({ target: G_TOKEN_ADDRESS, value: 0n, data: tagCalldata(data) }));
    expect(decide(batch(calls), true)).toEqual({ ok: true, kinds: ["cashout", "transfer"] });
  });

  it("doesn't open anything that was refused", () => {
    expect(decide(exec(G_TOKEN_ADDRESS, tagCalldata(approveOther)), true).ok).toBe(false);
    expect(decide(exec(GOOD_DROPS_ADDRESS, tagCalldata(setMax)), true).ok).toBe(false);
    expect(decide(exec(G_TOKEN_ADDRESS, tagCalldata(strayCashout)), true).ok).toBe(false);
    expect(decide(exec(GOOD_DROPS_ADDRESS, tagCalldata(claim)), false).ok).toBe(false);
  });
});
