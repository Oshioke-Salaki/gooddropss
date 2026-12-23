// Sending a returned withdrawal to the bank again: the rules, the server flow, and what we pay for.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeFunctionData } from "viem";
import { NextRequest } from "next/server";
import { USDT, USDT_ABI, droppedTooMuch, estimateNaira, microFrom, resendProblem, resendStatus } from "@/lib/resend";

const h = vi.hoisted(() => ({
  kv: new Map<string, string>(), hash: new Map<string, Map<string, string>>(), logs: [] as unknown[], chainDown: false,
  banned: false, calls: [] as { url: string; body?: Record<string, unknown> }[], info: {} as Record<string, unknown>, made: {} as Record<string, unknown>, status: "initiated", counted: 0,
}));
vi.mock("@/lib/redis", async (o) => ({ ...(await o<typeof import("@/lib/redis")>()), getRedis: () => ({
  set: async () => "OK", incr: async () => 1, expire: async () => 1, decr: async () => 0, del: async () => 1,
}) }));
vi.mock("@/lib/identityRoot", () => ({ resolveIdentityRoot: async (w: string) => w, isVerifiedHuman: async () => true }));
vi.mock("@/lib/bans", async (o) => ({ ...(await o<typeof import("@/lib/bans")>()), isBanned: async () => h.banned }));
vi.mock("@/lib/publicClient", () => ({ publicClient: {
  getBlockNumber: async () => 1000n,
  getLogs: async () => { if (h.chainDown) throw new Error("down"); return h.logs; },
} }));
vi.mock("@/lib/goodcashServer", async (o) => {
  const real = await o<typeof import("@/lib/goodcashServer")>();
  const m = (k: string) => h.hash.get(k) ?? h.hash.set(k, new Map()).get(k)!;
  const store = {
    get: async (k: string) => h.kv.get(k) ?? null,
    set: async (k: string, v: string, p: { nx?: boolean } = {}) => { if (p.nx && h.kv.has(k)) return false; h.kv.set(k, v); return true; },
    del: async (k: string) => { h.kv.delete(k); },
    hset: async (k: string, f: string, v: string) => { m(k).set(f, v); }, hgetall: async (k: string) => Object.fromEntries(m(k)), hdel: async (k: string, f: string) => { m(k).delete(f); },
    hincrby: async (_k: string, f: string) => { if (f === "count") h.counted++; }, sadd: async () => {}, scard: async () => 0, lpush: async () => {}, lrange: async () => [], incr: async () => 1,
  };
  return { ...real, store: () => store, gcConfig: () => ({ key: "k", mode: "live" }), cashOutEnabled: () => true, cashOutPaused: async () => false,
    banks: async () => ({ ok: true, data: [{ code: "OPAYNGPC", name: "OPay" }] }),
    gc: async (p: string) => ({ ok: true, status: 200, data: p.startsWith("/v1/limits") ? { feePercent: 1 } : p.startsWith("/v1/banks") ? { accountName: "ADA OKAFOR" } : { nairaPerDollar: 1430 } }) };
});

import { markReturned, saveOrder, store, syncCashOut, type OrderRecord, type Store } from "@/lib/goodcashServer";
import { followAgain, resendPaymentsOk, returnedFor, sendAgain } from "@/lib/resendServer";
import { POST } from "@/app/api/cashout/[id]/again/route";
import { POST as approve } from "@/app/api/sponsor/approve/route";
import { encodeCalls } from "@/lib/gas/op";
import { classify, decideCalls } from "@/lib/sponsorPolicy";
import { movesG } from "@/lib/paused";

const W = "0x1111111111111111111111111111111111111111", BANK = "0x2222222222222222222222222222222222222222", OTHER = "0x3333333333333333333333333333333333333333";
const ID = "04d8c11d-67ec-4375-ba36-3f57fe5f6c8b", AGAIN = "14d8c11d-67ec-4375-ba36-3f57fe5f6c8b";
const order: OrderRecord = { id: ID, wallet: W, root: W, day: "2026-12-23", amountG: "50589", amountWei: "1", naira: 7983, nairaPerDollar: 1430, accountName: "ADA OKAFOR", bankName: "Smartcash", accountLast4: "1234", createdAt: "2026-12-23T21:29:04Z" };
const later = () => new Date(Date.now() + 30 * 60_000).toISOString();
const pay = (to: string, amount: bigint) => ({ target: USDT as `0x${string}`, value: 0n, data: encodeFunctionData({ abi: USDT_ABI, functionName: "transfer", args: [to as `0x${string}`, amount] }) });
const s = () => store() as Store;

beforeEach(async () => {
  h.kv.clear(); h.hash.clear(); h.logs = []; h.chainDown = false; h.banned = false; h.calls = []; h.status = "initiated"; h.counted = 0;
  h.info = { canResend: true, available: "5.575147", bank: { institutionName: "Smartcash", last4: "1234", accountName: "ADA O." } };
  h.made = { orderId: AGAIN, receiveAddress: BANK, payAmountAtomic: "5570000", expectedNaira: "7860.5", validUntil: later(), bank: { institutionName: "Smartcash", last4: "1234", accountName: "ADA O." } };
  vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    h.calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const body = init?.method === "POST" ? h.made : url.includes("/resend?") ? h.info : { status: h.status };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  await saveOrder(s(), order);
  await markReturned(s(), order);
});
const posts = () => h.calls.filter((c) => c.body);

describe("the check before signing", () => {
  const ok = { payTo: BANK, amountMicro: "5570000", validUntil: later() };
  it("accepts exactly what we expect", () => expect(resendProblem(ok, W, 5_575_147n)).toBeNull());
  it.each([
    ["more than came back", { amountMicro: "5575148" }, "too_much"], ["nothing", { amountMicro: "0" }, "bad_amount"], ["not a number", { amountMicro: "5.5" }, "bad_amount"],
    ["no address", { payTo: "" }, "bad_pay_to"], ["the zero address", { payTo: `0x${"0".repeat(40)}` }, "bad_pay_to"], ["their own wallet", { payTo: W }, "bad_pay_to"],
    ["about to close", { validUntil: new Date(Date.now() + 60_000).toISOString() }, "expired"], ["no closing time", { validUntil: "" }, "expired"],
  ])("refuses %s", (_n, change, why) => expect(resendProblem({ ...ok, ...change }, W, 5_575_147n)).toBe(why));
  it("reads dollars exactly", () => { expect(microFrom("5.575147")).toBe(5_575_147n); expect(microFrom("7")).toBe(7_000_000n); expect(microFrom("x")).toBe(0n); expect(microFrom(5)).toBe(0n); });
  it("estimates naira, rounded down, never below zero", () => { expect(estimateNaira(5_575_147n, 1430)).toBe(7943); expect(estimateNaira(10_000n, 1430)).toBe(0); });
  it("shows a clearly lower amount before sending", () => { expect(droppedTooMuch(7865, 7860)).toBe(false); expect(droppedTooMuch(7865, 7600)).toBe(true); });
  it("never offers to pay again once a payment is seen, or for a status it doesn't know", () => {
    expect(resendStatus("initiated", false)).toBe("ready"); expect(resendStatus("initiated", true)).toBe("processing");
    expect(resendStatus("expired", true)).toBe("processing"); expect(resendStatus("something_new", false)).toBe("processing"); expect(resendStatus("settled", false)).toBe("paid");
  });
});

describe("finding it when the app opens", () => {
  it("costs no outside request when nothing came back", async () => { expect(await returnedFor(OTHER)).toEqual([]); expect(h.calls).toEqual([]); });
  it("offers it with the naira and the bank", async () => expect(await returnedFor(W.toUpperCase().replace("0X", "0x"))).toEqual([
    { id: ID, state: "waiting", naira: 7943, maxMicro: "5575147", bankName: "Smartcash", accountLast4: "1234", accountName: "ADA O." }]));
  it("is noted from GoodCash's own news that it came back", async () => {
    h.hash.clear();
    await syncCashOut(s(), { id: ID, mode: "live", status: "refunded", wallet: W, amountG: "50589", createdAt: order.createdAt });
    expect(await returnedFor(W)).toHaveLength(1);
  });
  it("hides it, but keeps looking for a day, when the money can't be seen", async () => {
    h.info = { canResend: false, reason: "moved" };
    expect(await returnedFor(W)).toEqual([]); expect(h.hash.get(`gd:cashout:back:${W}`)?.size).toBe(1);
    h.hash.get(`gd:cashout:back:${W}`)!.set(ID, String(Date.now() - 2 * 86_400_000));
    expect(await returnedFor(W)).toEqual([]); expect(h.hash.get(`gd:cashout:back:${W}`)?.size).toBe(0);
  });
});

describe("sending it again", () => {
  it("makes one payment, to the same bank, with no second fee", async () => {
    const r = await sendAgain(order);
    expect(r).toMatchObject({ ok: true, order: { id: AGAIN, payTo: BANK, amountMicro: "5570000", naira: 7860.5 } });
    expect(posts()).toEqual([{ url: `https://api.goodcash.xyz/orders/${ID}/resend`, body: { wallet: W } }]);
  });
  it("names the bank, never its code", async () => {
    (h.made as { bank: object }).bank = { institutionName: "OPAYNGPC", last4: "9", accountName: "A" };
    expect(await sendAgain(order)).toMatchObject({ ok: true, order: { bankName: "OPay" } });
  });
  it("won't make a second one while the first is on its way", async () => {
    await sendAgain(order); h.logs = [{}];
    expect(await sendAgain(order)).toMatchObject({ ok: false, code: "moving" }); expect(posts()).toHaveLength(1);
    expect((await returnedFor(W))[0].state).toBe("moving");
  });
  it("won't make a second one when it can't check the first", async () => {
    await sendAgain(order); h.chainDown = true;
    expect(await sendAgain(order)).toMatchObject({ ok: false, code: "unavailable" }); expect(posts()).toHaveLength(1);
  });
  it("starts over when the first was never paid", async () => { await sendAgain(order); expect(await sendAgain(order)).toMatchObject({ ok: true }); });
  it("counts it once when the bank is paid, and stops asking", async () => {
    await sendAgain(order); h.status = "settled";
    expect(await followAgain(ID)).toMatchObject({ status: "paid" }); await followAgain(ID); await returnedFor(W);
    expect(h.counted).toBe(1); expect(await returnedFor(W)).toEqual([]);
    expect(await sendAgain(order)).toMatchObject({ ok: false, code: "paid" });
    await markReturned(s(), order); expect(await returnedFor(W)).toEqual([]); // late news can't bring it back
  });
  it("can be tried again with another bank when it comes back a second time", async () => {
    await sendAgain(order); h.status = "refunded"; h.logs = [{}];
    expect(await followAgain(ID)).toMatchObject({ status: "refunded" });
    expect((await returnedFor(W))[0].state).toBe("waiting");
    await sendAgain(order, { bankCode: "GTB", accountNumber: "0123456789", accountName: "ADA OKAFOR" });
    expect(posts()[1].body?.recipient).toEqual({ institution: "GTB", accountIdentifier: "0123456789", accountName: "ADA OKAFOR" });
  });
  it.each([["more than came back", { payAmountAtomic: "9000000" }], ["no address", { receiveAddress: "" }], ["no naira", { expectedNaira: "0" }]])("refuses an order with %s", async (_n, change) => {
    h.made = { ...h.made, ...change };
    expect(await sendAgain(order)).toMatchObject({ ok: false, code: "unsafe" }); expect(await resendPaymentsOk([pay(BANK, 9_000_000n)], W)).toBe(false);
  });
  it("is capped by our own record too, if GoodCash claims far more came back", async () => {
    h.info = { ...h.info, available: "500" }; h.made = { ...h.made, payAmountAtomic: "400000000" };
    expect(await sendAgain(order)).toMatchObject({ ok: false, code: "unsafe" });
  });
});

describe("who may ask", () => {
  const ask = (body: object, id = ID) => POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  it("only the wallet it belongs to", async () => { expect((await ask({ wallet: OTHER })).status).toBe(404); expect((await ask({ wallet: W })).status).toBe(201); });
  it("not a paused player", async () => { h.banned = true; expect((await ask({ wallet: W })).status).toBe(403); expect(posts()).toEqual([]); });
  it("uses the bank's own name for a new account", async () => {
    await ask({ wallet: W, bankCode: "GTB", accountNumber: "0123456789", accountName: "SOMEONE ELSE" });
    expect(posts()[0].body?.recipient).toMatchObject({ accountName: "ADA OKAFOR" });
    expect((await ask({ wallet: W, bankCode: "GTB", accountNumber: "12" })).status).toBe(400);
  });
});

describe("what we pay the network cost for", () => {
  it("knows the payment, and that it moves money out", () => {
    expect(classify(pay(BANK, 1n))).toBe("resend"); expect(classify(pay(BANK, 0n))).toBeNull(); expect(movesG(["resend"])).toBe(true);
    expect(classify({ ...pay(BANK, 1n), data: encodeFunctionData({ abi: USDT_ABI, functionName: "balanceOf", args: [BANK] }) })).toBeNull();
    expect(classify({ ...pay(BANK, 1n), data: `0x095ea7b3${"0".repeat(24)}${BANK.slice(2)}${"f".repeat(64)}` })).toBeNull(); // an approval
    expect(decideCalls([pay(BANK, 1n)], false).ok).toBe(false);
  });
  it("only that wallet, that address and that exact amount", async () => {
    await sendAgain(order);
    expect(await resendPaymentsOk([pay(BANK, 5_570_000n)], W)).toBe(true);
    expect(await resendPaymentsOk([pay(BANK, 5_570_000n)], OTHER)).toBe(false);
    expect(await resendPaymentsOk([pay(BANK, 5_569_999n)], W)).toBe(false);
    expect(await resendPaymentsOk([pay(OTHER, 5_570_000n)], W)).toBe(false);
    expect(await resendPaymentsOk([pay(BANK, 5_570_000n), pay(BANK, 5_570_000n)], W)).toBe(false);
  });
  it("is asked before Alchemy pays", async () => {
    vi.stubEnv("SPONSOR_WEBHOOK_SECRET", "s"); vi.stubEnv("NEXT_PUBLIC_ALCHEMY_POLICY_ID", "");
    await sendAgain(order);
    const asked = async (amount: bigint) => (await (await approve(new NextRequest("http://x/api?key=s", { method: "POST", body: JSON.stringify({ chainId: 42220, userOperation: { sender: W, nonce: String(amount), callData: encodeCalls([pay(BANK, amount)] as never) } }) }))).json()).approved;
    expect(await asked(5_570_000n)).toBe(true); expect(await asked(5_000_000n)).toBe(false);
    h.banned = true; expect(await asked(5_570_000n)).toBe(false);
    vi.unstubAllEnvs();
  });
});
