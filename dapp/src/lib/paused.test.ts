// Paused players can't move G$ out: the rule, the app's check, and the server's.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { encodeFunctionData, parseAbi, type Hex } from "viem";
import { friendlyClaimError } from "@/lib/claimErrors";
import { G_TOKEN_ADDRESS, GOOD_DROPS_ABI, GOOD_DROPS_ADDRESS } from "@/lib/contracts";
import { __test, movesG, PAUSED_SEND_MESSAGE, PausedError, refusePaused } from "@/lib/paused";
import { classify } from "@/lib/sponsorPolicy";
import { encodeCalls } from "@/lib/gas/op";

const h = vi.hoisted(() => ({ banned: new Set<string>(), data: new Map<string, number | string>(), down: false }));
vi.mock("@/lib/redis", async (o) => ({
  ...(await o<typeof import("@/lib/redis")>()),
  getRedis: () => ({
    sismember: async (_k: string, r: string) => { if (h.down) throw new Error("down"); return h.banned.has(r) ? 1 : 0; },
    set: async (k: string, v: string) => (h.data.has(k) ? null : (h.data.set(k, v), "OK")),
    incr: async (k: string) => { const n = Number(h.data.get(k) ?? 0) + 1; h.data.set(k, n); return n; },
    expire: async () => 1, decr: async () => 0, del: async () => 1,
  }),
}));
const ROOT = "0x2222222222222222222222222222222222222222";
vi.mock("@/lib/identityRoot", () => ({ resolveIdentityRoot: async () => ROOT, isVerifiedHuman: async () => true }));
vi.mock("@/lib/goodcashServer", async (o) => ({
  ...(await o<typeof import("@/lib/goodcashServer")>()),
  cashOutEnabled: () => true, cashOutPaused: async () => false, store: () => ({}), underLimit: async () => true,
  withPersonLock: async () => { throw new Error("reached the money"); },
}));

import { GET as isPaused } from "@/app/api/paused/route";
import { POST as approve } from "@/app/api/sponsor/approve/route";
import { POST as cashOut } from "@/app/api/cashout/route";

const A = "0x1111111111111111111111111111111111111111" as const;
type Call = { target: `0x${string}`; value: bigint; data: Hex };
const transfer: Call = { target: G_TOKEN_ADDRESS, value: 0n, data: encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), args: [A, 5n] }) };
const takeBack: Call = { target: GOOD_DROPS_ADDRESS, value: 0n, data: encodeFunctionData({ abi: GOOD_DROPS_ABI as never, functionName: "reclaimManyExpired", args: [[1n]] } as never) as Hex };

beforeEach(() => { h.banned.clear(); h.data.clear(); h.down = false; __test.reset(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.spyOn(console, "warn").mockImplementation(() => {}); });

describe("what counts as moving G$ out", () => {
  it("sending, approving, hiding and withdrawing do; claiming, taking back and voting don't", () => {
    for (const k of ["transfer", "approve", "drop", "cashout"] as const) expect(movesG(["claim", k])).toBe(true);
    expect(movesG(["claim", "manage", "vote", null])).toBe(false);
    expect(movesG([classify(transfer)])).toBe(true);
    expect(movesG([classify(takeBack)])).toBe(false);
  });
});

describe("the app's check", () => {
  const answer = (f: () => Promise<Response>) => { const spy = vi.fn(f); vi.stubGlobal("fetch", spy); return spy; };
  it("stops a paused player, every time they try", async () => {
    const f = answer(async () => Response.json({ paused: true }));
    await expect(refusePaused(A)).rejects.toBeInstanceOf(PausedError);
    await expect(refusePaused(A)).rejects.toBeInstanceOf(PausedError);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("asks once a minute for everyone else", async () => {
    const f = answer(async () => Response.json({ paused: false }));
    await refusePaused(A); await refusePaused(A.toUpperCase().replace("0X", "0x"));
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("never blocks when we can't tell, and asks again next time", async () => {
    const f = answer(async () => { throw new Error("offline"); });
    await refusePaused(A); await refusePaused(A);
    expect(f).toHaveBeenCalledTimes(2);
    answer(async () => Response.json({ paused: false }, { status: 503 }));
    await refusePaused(A);
  });
  it("says why, wherever it's shown", () => {
    expect(friendlyClaimError(new PausedError())).toEqual({ message: PAUSED_SEND_MESSAGE, terminal: true, kind: "paused" });
  });
});

describe("the server", () => {
  it("answers for any wallet of the person", async () => {
    const ask = async (a: string) => { const r = await isPaused(new NextRequest(`https://x.test/api/paused?address=${a}`)); return [r.status, await r.json()]; };
    expect(await ask(A)).toEqual([200, { paused: false }]);
    h.banned.add(ROOT);
    expect(await ask(A)).toEqual([200, { paused: true }]);
    expect((await ask("nope"))[0]).toBe(400);
  });

  it("won't pay to move a paused player's G$, however often it's asked, but still pays to take back a drop", async () => {
    vi.stubEnv("SPONSOR_WEBHOOK_SECRET", "s"); vi.stubEnv("NEXT_PUBLIC_ALCHEMY_POLICY_ID", "");
    const ask = async (call: Call, nonce: string) => ((await (await approve(new NextRequest("https://x.test/api/sponsor/approve?key=s", {
      method: "POST", body: JSON.stringify({ chainId: 42220, userOperation: { sender: A, nonce, callData: encodeCalls([call]) } }),
    }))).json()) as { approved: boolean }).approved;
    expect(await ask(transfer, "1")).toBe(true);
    h.banned.add(ROOT);
    expect(await ask(transfer, "2")).toBe(false);
    expect(await ask(transfer, "2")).toBe(false);
    expect(await ask(transfer, "1")).toBe(false); // approved before the pause, asked about again after it
    expect(await ask(takeBack, "3")).toBe(true);
  });

  it("won't start a withdrawal for a paused player", async () => {
    const go = () => cashOut(new NextRequest("https://x.test/api/cashout", { method: "POST", body: JSON.stringify({
      wallet: A, amountG: "5000", bankCode: "058", accountNumber: "0123456789", feePercentShown: 1, attemptKey: "abcdefgh1234",
    }) }));
    h.banned.add(ROOT);
    const r = await go();
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: PAUSED_SEND_MESSAGE, code: "account_paused" });
    h.banned.clear();
    await expect(go()).rejects.toThrow("reached the money");
  });
});
