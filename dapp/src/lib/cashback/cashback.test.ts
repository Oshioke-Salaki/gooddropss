import { describe, it, expect } from "vitest";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { FakeChain } from "@/lib/alwaysOn/fakeChain";
import { runEngine, type Facts } from "@/lib/alwaysOn/engine";
import { aonKeys, type Kv, type PendingOp } from "@/lib/alwaysOn/store";
import { fromJson, held, live, toWei } from "@/lib/alwaysOn/ledger";
import { rng } from "@/lib/alwaysOn/placement";
import {
  accountId, cashbackDigest, cashbackFor, cashbackHint, collectWindow, DEFAULTS, FUND_WITHIN_S,
  lagosMonth, parseCashbackHint, readyDay, validateCashback, type CashbackOffer,
} from "@/lib/cashback/config";
import { parseDropHint } from "@/lib/utils";
import { cbKeys, earnCashback, getItems, itemForPayment, itemLinks, itemState } from "@/lib/cashback/store";

const MON_NOON = Date.UTC(2026, 11, 14, 11, 0) / 1000; // Monday 12:00 in Lagos
const OWNER = "0x0aa0000000000000000000000000000000000001";
const SHOP_WALLET = "0x0bb0000000000000000000000000000000000002";
const CUSTOMER = "0xc1a1";
const START = toWei(10_000);
const G = (n: number) => toWei(n);
const SPOT = { id: "shop1", lat: 9.07, lng: 7.47, ownerAddress: OWNER, wallet: SHOP_WALLET };

describe("cashback rules", () => {
  it("checks settings in words a shop can act on", () => {
    expect(validateCashback(DEFAULTS)).toEqual({ ok: true, settings: DEFAULTS });
    expect(validateCashback({ ...DEFAULTS, percent: 30 })).toMatchObject({ ok: false, error: expect.stringMatching(/1% to 20%/) });
    expect(validateCashback({ ...DEFAULTS, capG: 0 })).toMatchObject({ ok: false });
    expect(validateCashback({ ...DEFAULTS, percent: 5, minPaymentG: 10 })).toMatchObject({ ok: false, error: expect.stringMatching(/at least 20 G\$/) });
    expect(validateCashback({ ...DEFAULTS, monthlyBudgetG: 10 })).toMatchObject({ ok: false, error: expect.stringMatching(/monthly budget/) });
    expect(validateCashback({ ...DEFAULTS, percent: 2.5 })).toMatchObject({ ok: false });
  });

  it("gives whole G$ back, capped, only above the smallest payment", () => {
    const s = { ...DEFAULTS, percent: 5, capG: 50, minPaymentG: 100 };
    expect(cashbackFor(G(99), s)).toBe(0);
    expect(cashbackFor(G(100), s)).toBe(5);
    expect(cashbackFor(G(259), s)).toBe(12);
    expect(cashbackFor(G(5_000), s)).toBe(50);
    expect(cashbackFor(G(150) + 999n, s)).toBe(7);
  });

  it("opens the next day in Nigeria and stays 7 days", () => {
    const w = collectWindow(MON_NOON);
    expect(w.availableAt).toBe(Date.UTC(2026, 11, 14, 23, 0) / 1000); // Tuesday 00:00 Lagos
    expect(w.expiry - w.availableAt).toBe(7 * 86_400);
    // 23:30 Lagos still opens at the next midnight, not a day later.
    expect(collectWindow(Date.UTC(2026, 11, 14, 22, 30) / 1000).availableAt).toBe(w.availableAt);
    expect(lagosMonth(Date.UTC(2026, 11, 31, 23, 30) / 1000)).toBe("2027-01");
  });

  it("says when cashback is ready in plain words", () => {
    const w = collectWindow(MON_NOON);
    expect(readyDay(w.availableAt, MON_NOON)).toBe("tomorrow");
    expect(readyDay(w.availableAt + 6 * 86_400, MON_NOON)).toBe("Mon 21 Dec");
  });

  it("tags drops privately, reads the tag back, and fits the clue limit", () => {
    const h = cashbackHint("shop1", 42, "Mama Put Kitchen");
    expect(h).toBe("[P:][K:shop1.42]Cashback at Mama Put Kitchen");
    expect(parseCashbackHint(h)).toEqual({ spotId: "shop1", n: 42, key: "shop1.42" });
    expect(parseCashbackHint("[K:shop1.42]spoof")).toBeNull();
    expect(parseCashbackHint("[C:aon1]Somewhere")).toBeNull();
    // The drop page shows the clue without the key, and treats it as private.
    expect(parseDropHint(h)).toMatchObject({ isPrivate: true, target: null, hint: "Cashback at Mama Put Kitchen" });
    expect(new TextEncoder().encode(cashbackHint("shop1", 1, "ẞ".repeat(300))).length).toBeLessThanOrEqual(200);
    expect(() => cashbackHint("bad id]", 1, "x")).toThrow();
    expect(cashbackDigest(DEFAULTS)).toBe(cashbackDigest({ ...DEFAULTS }));
    expect(cashbackDigest(DEFAULTS)).not.toBe(cashbackDigest({ ...DEFAULTS, percent: 6 }));
  });
});

function offer(over: Partial<CashbackOffer> = {}): CashbackOffer {
  return { ...DEFAULTS, spotId: SPOT.id, owner: OWNER, status: "active", createdAt: 1, updatedAt: 1, shopName: "Mama Put", ...over };
}

async function setup(o: Partial<CashbackOffer> = {}) {
  const redis = new FakeRedis();
  const kv = redis as unknown as Kv;
  const chain = new FakeChain();
  chain.t = MON_NOON;
  chain.give(OWNER, START);
  chain.allow.set(OWNER, toWei(5_000));
  await kv.set(cbKeys.offer(SPOT.id), offer(o));
  await kv.sadd(cbKeys.index(), SPOT.id);
  const facts: Facts = {
    liveDrops: async () => [], candidates: async () => [], cellStatus: async () => new Map(),
    seederDrops: async () => chain.seederDrops(),
  };
  let seed = 3;
  const run = async () => {
    const r = await runEngine({ kv, chain, facts, runEveryMin: 10, rand: rng(seed++) });
    if (!r.ran) throw new Error("busy");
    return r.health;
  };
  let tx = 0;
  const pay = (g: number, root = "0xroot1", payer = CUSTOMER) =>
    earnCashback(kv, { spot: SPOT, payer, root, payTx: `0xpay${tx++}`, paymentWei: G(g), nowS: chain.t });
  const totals = async () => fromJson(await kv.get(aonKeys.totals(accountId(SPOT.id))));
  const balanced = async () => {
    const t = await totals();
    let customers = 0n;
    for (const [a, b] of chain.bal) if (![OWNER, chain.seeder, chain.contract].includes(a)) customers += b;
    expect(chain.g(OWNER) + chain.g(chain.seeder) + chain.g(chain.contract) + customers).toBe(START);
    expect(held(t)).toBe(chain.g(chain.seeder));
    expect(live(t)).toBe(chain.locked());
    expect(t.claimed).toBe(customers);
  };
  const cashbackDrops = () => [...chain.drops].filter(([, d]) => d.hint.startsWith("[P:][K:"));
  return { kv, chain, run, pay, totals, balanced, cashbackDrops };
}

describe("earning cashback", () => {
  it("earns once per person per day, within the month's budget", async () => {
    const s = await setup({ monthlyBudgetG: 1_000 });
    const a = await s.pay(500);
    expect(a).toMatchObject({ earned: true, item: { amountG: 25, root: "0xroot1", key: "shop1.1" } });
    expect(await s.pay(500)).toEqual({ earned: false, reason: "once-a-day" });
    // Another wallet of the same person is still the same person.
    expect(await s.pay(500, "0xroot1", "0xc1a2")).toEqual({ earned: false, reason: "once-a-day" });
    expect(await s.pay(1_000, "0xroot2")).toMatchObject({ earned: true, item: { amountG: 50 } });
    // A payment reported again (the till got there first) still finds what it earned.
    if (!a.earned) throw new Error("expected cashback");
    expect(await itemForPayment(s.kv, a.item.payTx.toUpperCase())).toMatchObject({ key: "shop1.1", amountG: 25 });
    expect(await itemForPayment(s.kv, "0xnothing")).toBeNull();
    // 25 + 50 = 75 > 60: refused, and the refused amount isn't held against the month.
    const s2 = await setup({ monthlyBudgetG: 60 });
    await s2.pay(500);
    expect(await s2.pay(1_000, "0xroot2")).toEqual({ earned: false, reason: "budget" });
    expect(await s2.pay(600, "0xroot3")).toMatchObject({ earned: true, item: { amountG: 30 } });
    expect(await s2.pay(500, "0xroot2")).toMatchObject({ earned: false });
  });

  it("never pays the shop's own people, unverified payers, or small payments", async () => {
    const s = await setup();
    expect(await s.pay(500, null as unknown as string)).toEqual({ earned: false, reason: "not-verified" });
    expect(await s.pay(500, OWNER)).toEqual({ earned: false, reason: "owner" });
    expect(await s.pay(500, "0xroot9", SHOP_WALLET)).toEqual({ earned: false, reason: "owner" });
    expect(await s.pay(10)).toEqual({ earned: false, reason: "too-small" });
    const paused = await setup({ status: "paused" });
    expect(await paused.pay(500)).toEqual({ earned: false, reason: "no-offer" });
  });
});

describe("paying cashback out", () => {
  it("pulls only what's owed and hides one drop per cashback, for the payer only", async () => {
    const s = await setup();
    await s.pay(500);                 // 25
    await s.pay(300, "0xroot2");      // 15
    const h = await s.run();
    expect(h.ready).toBe(true);
    expect(h.campaigns[accountId(SPOT.id)]).toMatchObject({ plan: "cashback", placed: 2 });
    expect(s.chain.calls.filter((c) => c === "pull")).toHaveLength(1);
    expect(s.chain.g(OWNER)).toBe(START - G(40));
    const drops = s.cashbackDrops();
    expect(drops.map(([, d]) => [d.hint, d.lat, d.lng, Number(d.amount / G(1))])).toEqual([
      ["[P:][K:shop1.1]Cashback at Mama Put", 0, 0, 25],
      ["[P:][K:shop1.2]Cashback at Mama Put", 0, 0, 15],
    ]);
    const links = await itemLinks(s.kv, ["shop1.1", "shop1.2"]);
    expect(links.map((l) => l.dropId)).toEqual(drops.map(([id]) => id));
    expect(await s.kv.zrange(cbKeys.queue(), 0, -1)).toEqual([]);
    const [it] = await getItems(s.kv, ["shop1.1"]);
    expect(itemState(it, s.chain.t, { ...links[0], chainStatus: 0 })).toBe("waiting");
    expect(itemState(it, it.availableAt, { ...links[0], chainStatus: 0 })).toBe("ready");
    await s.balanced();

    // A second run sends nothing new.
    s.chain.calls = [];
    await s.run();
    expect(s.chain.calls.filter((c) => c === "create" || c === "pull")).toEqual([]);

    // Collected the next day: recorded as given.
    s.chain.t = it.availableAt + 60;
    s.chain.claim(drops[0][0], CUSTOMER);
    await s.run();
    expect((await s.totals()).claimed).toBe(G(25));
    expect(itemState(it, s.chain.t, { ...links[0], chainStatus: 1 })).toBe("collected");
    await s.balanced();
  });

  it("takes back uncollected cashback after 7 days and reuses it before pulling more", async () => {
    const s = await setup();
    await s.pay(500);
    await s.run();
    const [it] = await getItems(s.kv, ["shop1.1"]);
    s.chain.t = it.expiry + 120;
    await s.run();
    expect(s.cashbackDrops()[0][1].status).toBe(2);
    expect(held(await s.totals())).toBe(G(25));
    s.chain.calls = [];
    await s.pay(400, "0xroot2"); // 20 back
    await s.run();
    expect(s.chain.calls).not.toContain("pull");
    expect(held(await s.totals())).toBe(G(5));
    await s.balanced();
  });

  it("turning cashback off refunds what's held and lets queued cashback go", async () => {
    const s = await setup();
    await s.pay(500);
    await s.run();
    const [it] = await getItems(s.kv, ["shop1.1"]);
    s.chain.t = it.expiry + 120;
    await s.run();                       // 25 G$ back in the seeding wallet
    await s.pay(400, "0xroot2");         // queued, not sent yet
    await s.kv.set(cbKeys.offer(SPOT.id), offer({ status: "ended" }));
    await s.run();
    expect(s.chain.g(OWNER)).toBe(START);
    expect(held(await s.totals())).toBe(0n);
    expect((await itemLinks(s.kv, ["shop1.2"]))[0].done).toBe("ended");
    expect(await s.kv.get(cbKeys.month(SPOT.id, lagosMonth(it.earnedAt)))).toBe(25);
    await s.balanced();
  });

  it("waits when the shop's limit is too low, then lets the cashback go after 3 days", async () => {
    const s = await setup();
    s.chain.allow.set(OWNER, G(10));
    await s.pay(500);
    const h = await s.run();
    expect(h.campaigns[accountId(SPOT.id)].plan).toBe("no-funds");
    expect(s.cashbackDrops()).toHaveLength(0);
    expect(await s.kv.zrange(cbKeys.queue(), 0, -1)).toEqual(["shop1.1"]);
    s.chain.t += FUND_WITHIN_S + 60;
    await s.run();
    expect((await itemLinks(s.kv, ["shop1.1"]))[0].done).toBe("no-funds");
    expect(await s.kv.zrange(cbKeys.queue(), 0, -1)).toEqual([]);
    await s.balanced();
  });

  it("finds a cashback drop whose run died before saving the hash, and never sends it twice", async () => {
    const s = await setup();
    await s.pay(500);
    s.chain.faults.create = "diedBefore";
    const h1 = await s.run();
    expect(h1.ready).toBe(false);
    expect((await s.kv.get<PendingOp>(aonKeys.pending()))?.ref).toBe("shop1.1");
    await s.run();
    await s.run();
    expect(s.cashbackDrops()).toHaveLength(1);
    expect((await itemLinks(s.kv, ["shop1.1"]))[0].dropId).toBe(s.cashbackDrops()[0][0]);
    expect(await s.kv.zrange(cbKeys.queue(), 0, -1)).toEqual([]);
    await s.balanced();
  });

  it("finishes a cashback drop whose run died after sending it", async () => {
    const s = await setup();
    await s.pay(500);
    s.chain.faults.create = "diedAfter";
    await s.run();
    await s.run();
    await s.run();
    expect(s.cashbackDrops()).toHaveLength(1);
    expect((await itemLinks(s.kv, ["shop1.1"]))[0].dropId).toBe(s.cashbackDrops()[0][0]);
    await s.balanced();
  });
});

describe("cashback actions", () => {
  const spot = { id: "shop1", name: "Mama Put", ownerAddress: OWNER, status: "active" };
  const ctx = { owner: OWNER, spot, nowS: 100 };

  it("saves, pauses, resumes and ends; only the owner, only a live shop", async () => {
    const { ownerAct } = await import("@/lib/cashback/actions");
    const kv = new FakeRedis() as unknown as Kv;
    expect(await ownerAct(kv, { action: "save", settings: DEFAULTS }, { ...ctx, owner: "0x0000000000000000000000000000000000000009" }))
      .toMatchObject({ ok: false, status: 403 });
    expect(await ownerAct(kv, { action: "save", settings: DEFAULTS }, { ...ctx, spot: { ...spot, status: "pending" } }))
      .toMatchObject({ ok: false, status: 409 });
    expect(await ownerAct(kv, { action: "save", settings: { ...DEFAULTS, percent: 50 } }, ctx)).toMatchObject({ ok: false, status: 400 });
    expect(await ownerAct(kv, { action: "pause" }, ctx)).toMatchObject({ ok: false, status: 404 });

    const saved = await ownerAct(kv, { action: "save", settings: DEFAULTS }, ctx);
    expect(saved).toMatchObject({ ok: true, offer: { status: "active", shopName: "Mama Put", owner: OWNER } });
    expect(await kv.smembers(cbKeys.index())).toEqual(["shop1"]);
    expect(await ownerAct(kv, { action: "pause" }, ctx)).toMatchObject({ ok: true, offer: { status: "paused", pausedBy: "owner" } });
    // Saving new numbers while paused keeps it paused.
    expect(await ownerAct(kv, { action: "save", settings: { ...DEFAULTS, percent: 8 } }, ctx)).toMatchObject({ ok: true, offer: { status: "paused", percent: 8 } });
    expect(await ownerAct(kv, { action: "resume" }, ctx)).toMatchObject({ ok: true, offer: { status: "active" } });
    expect(await ownerAct(kv, { action: "end" }, ctx)).toMatchObject({ ok: true, offer: { status: "ended" } });
    expect(await ownerAct(kv, { action: "resume" }, ctx)).toMatchObject({ ok: false, status: 404 });
    // Starting again after ending is a fresh start.
    expect(await ownerAct(kv, { action: "save", settings: DEFAULTS }, { ...ctx, nowS: 500 })).toMatchObject({ ok: true, offer: { status: "active", createdAt: 500 } });
  });

  it("an admin pause can't be undone by the shop", async () => {
    const { ownerAct, adminAct } = await import("@/lib/cashback/actions");
    const kv = new FakeRedis() as unknown as Kv;
    await ownerAct(kv, { action: "save", settings: DEFAULTS }, ctx);
    expect(await adminAct(kv, "shop1", "pause", 200)).toMatchObject({ ok: true, offer: { status: "paused", pausedBy: "admin" } });
    expect(await ownerAct(kv, { action: "resume" }, ctx)).toMatchObject({ ok: false, status: 403 });
    expect(await ownerAct(kv, { action: "save", settings: DEFAULTS }, ctx)).toMatchObject({ ok: true, offer: { status: "paused", pausedBy: "admin" } });
    expect(await adminAct(kv, "shop1", "resume", 300)).toMatchObject({ ok: true, offer: { status: "active" } });
  });

  it("signatures are bound to the exact action and used once", async () => {
    const { verifyCashbackSignature } = await import("@/lib/cashback/actions");
    const { cashbackMessage } = await import("@/lib/cashback/config");
    const kv = new FakeRedis() as unknown as Kv;
    const now = 1_000_000;
    const seen: string[] = [];
    const verify = async (a: { message: string }) => { seen.push(a.message); return a.message === cashbackMessage("pause", "shop1", now, "none"); };
    const args = { address: OWNER, signature: "0xabc", timestamp: now, action: "pause" as const, spotId: "shop1", digest: "none" };
    expect(await verifyCashbackSignature(kv, args, verify, now)).toBeNull();
    expect(await verifyCashbackSignature(kv, args, verify, now)).toMatch(/already/);
    expect(await verifyCashbackSignature(kv, { ...args, signature: "0xdef", action: "end" }, verify, now)).toMatch(/confirm/);
    expect(await verifyCashbackSignature(kv, { ...args, signature: "0x123" }, verify, now + 11 * 60_000)).toMatch(/too long/);
  });
});
