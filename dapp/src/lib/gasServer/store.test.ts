// The gas server's rules for never paying twice and never overspending, run
// through the real Redis scripts.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { keys } from "@/lib/redis";
import { testRedis } from "./testing/redis";
import {
  LEASE_MS, cancel, commit, fill, lookUp, nextNonce, opRef, overRate, replace, reserve, settle, takeBack, waiting, type Counter,
} from "./store";

const d = testRedis();
afterAll(() => d.close());
beforeEach(() => d.flush());

const W = "0x00000000000000000000000000000000000000AA";
const S = "0x00000000000000000000000000000000000000Bb";
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const tx = (n: number) => `0x${(0xf000 + n).toString(16).padStart(64, "0")}` as Hex;
const day = "2026-12-23";
const limits = (o: { cost?: number; person?: number; max?: number; budget?: number; who?: string } = {}): Counter[] => [
  { name: "person", key: keys.sponsorWho(o.who ?? S, day), amount: 1, max: o.person ?? 40 },
  { name: "day", key: keys.sponsorDay(day), amount: 1, max: o.max ?? 2000 },
  { name: "budget", key: keys.gwBudget(day), amount: o.cost ?? 100_000, max: o.budget ?? 150_000_000 },
];
const n = async (k: string) => Number((await d.get(k)) ?? 0);
const spent = () => n(keys.gwBudget(day));
const people = () => n(keys.sponsorWho(S, day));
const ref = (i: number, token = `t${i}`, nonce = BigInt(i)) => opRef(id(i), S, nonce, token);
const send = async (i: number, nonce: number, chainNonce = 0) => {
  await reserve(d, ref(i), limits());
  return commit(d, W, ref(i), { nonce, chainNonce, tx: tx(i), raw: "0x01", cost: 100_000 });
};

describe("one signed request", () => {
  it("is counted once, sent once, and always answers the same after", async () => {
    expect((await send(1, 0)).s).toBe("ok");
    expect(await reserve(d, ref(1, "another"), limits())).toEqual({ s: "sent", tx: tx(1) });
    expect(await commit(d, W, ref(1, "another"), { nonce: 1, chainNonce: 0, tx: tx(99), raw: "0x02", cost: 1 })).toEqual({ s: "sent", tx: tx(1) });
    expect([await people(), await spent(), await nextNonce(d, W)]).toEqual([1, 100_000, 1]);
    expect(await lookUp(d, id(1))).toMatchObject({ st: "sent", tx: tx(1) });
  });

  it("asked 30 times at once, only one ask gets to work on it", async () => {
    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => reserve(d, ref(1, `t${i}`), limits())));
    expect(all.filter((r) => r.s === "ok")).toHaveLength(1);
    expect(all.filter((r) => r.s === "pending")).toHaveLength(29);
    expect(await people()).toBe(1);
  });

  it("a lost reply can be repeated: reserve, commit, cancel, settle", async () => {
    await reserve(d, ref(1), limits()); expect((await reserve(d, ref(1), limits())).s).toBe("ok");
    expect(await people()).toBe(1);
    const c = { nonce: 0, chainNonce: 0, tx: tx(1), raw: "0x01" as Hex, cost: 100_000 };
    expect((await commit(d, W, ref(1), c)).s).toBe("ok"); expect((await commit(d, W, ref(1), c)).s).toBe("ok");
    expect(await nextNonce(d, W)).toBe(1);
    expect((await cancel(d, ref(1))).s).toBe("sent"); // too late: it's sent
    expect((await lookUp(d, id(1)))?.st).toBe("sent");
    await settle(d, W, day, 0, 70_000, "ok"); await settle(d, W, day, 0, 70_000, "ok");
    expect(await spent()).toBe(70_000);
    expect(await d.hget(keys.gwStats(day), "ok")).toBe("1");
  });

  it("a server that died before sending is taken over once its lease ends, without counting twice", async () => {
    const t0 = Date.now();
    await reserve(d, ref(1, "dead"), limits(), t0);
    expect((await reserve(d, ref(1, "new"), limits(), t0 + 1000)).s).toBe("pending");
    expect((await reserve(d, ref(1, "new"), limits(), t0 + LEASE_MS + 1)).s).toBe("ok");
    expect(await people()).toBe(1);
    // The first one waking up late can no longer send.
    expect((await commit(d, W, ref(1, "dead"), { nonce: 0, chainNonce: 0, tx: tx(1), raw: "0x01", cost: 1 })).s).toBe("lost");
    expect((await commit(d, W, ref(1, "new"), { nonce: 0, chainNonce: 0, tx: tx(2), raw: "0x01", cost: 1 })).s).toBe("ok");
  });

  it("refused after reserving: everything is given back", async () => {
    await reserve(d, ref(1), limits()); await cancel(d, ref(1)); await cancel(d, ref(1));
    expect([await people(), await spent(), await n(keys.sponsorDay(day))]).toEqual([0, 0, 0]);
    expect((await lookUp(d, id(1)))?.st).toBe("dead");
    expect((await reserve(d, ref(2, "x", 1n), limits())).s).toBe("ok"); // the wallet's nonce is free again
  });
});

describe("calling a request off", () => {
  it("before it's sent: it can never be sent, even by an ask already at work", async () => {
    await reserve(d, ref(1), limits());
    expect((await cancel(d, ref(1))).s).toBe("dead");
    expect((await commit(d, W, ref(1), { nonce: 0, chainNonce: 0, tx: tx(1), raw: "0x01", cost: 1 })).s).toBe("lost");
    expect((await reserve(d, ref(1), limits())).s).toBe("dead");
    expect([await people(), await spent(), await nextNonce(d, W)]).toEqual([0, 0, 0]);
  });
  it("before the server has even seen it", async () => {
    expect((await cancel(d, ref(1))).s).toBe("dead");
    expect((await reserve(d, ref(1), limits())).s).toBe("dead");
  });
  it("too late: says it was sent", async () => {
    await send(1, 0);
    expect(await cancel(d, ref(1))).toEqual({ s: "sent", tx: tx(1) });
  });
  it("a race between sending and calling off has exactly one winner", async () => {
    for (let i = 1; i <= 20; i++) {
      await reserve(d, ref(i), limits());
      const next = await nextNonce(d, W);
      const [c, x] = await Promise.all([commit(d, W, ref(i), { nonce: next, chainNonce: 0, tx: tx(i), raw: "0x01", cost: 1 }), cancel(d, ref(i))]);
      expect([`${c.s}/${x.s}`]).toEqual([expect.stringMatching(/^(ok\/sent|lost\/dead)$/)]);
    }
  });
});

describe("two requests from the same wallet", () => {
  it("with the same nonce: the second waits its turn", async () => {
    await reserve(d, opRef(id(1), S, 7n, "a"), limits());
    expect((await reserve(d, opRef(id(2), S, 7n, "b"), limits())).s).toBe("busy");
    expect(await people()).toBe(1);
    await cancel(d, opRef(id(1), S, 7n, "a"));
    expect((await reserve(d, opRef(id(2), S, 7n, "b"), limits())).s).toBe("ok");
  });
});

describe("a request whose server died before sending", () => {
  it("gives up its place and its count once its lease ends, and can never come back", async () => {
    const t0 = Date.now(); const [a, b] = [opRef(id(1), S, 7n, "a"), opRef(id(2), S, 7n, "b")];
    await reserve(d, a, limits(), t0);
    expect((await reserve(d, b, limits(), t0 + LEASE_MS - 1)).s).toBe("busy");
    expect((await reserve(d, b, limits(), t0 + LEASE_MS + 1)).s).toBe("ok");
    expect([await people(), await spent()]).toEqual([1, 100_000]);
    expect((await commit(d, W, a, { nonce: 0, chainNonce: 0, tx: tx(1), raw: "0x01", cost: 1 })).s).toBe("lost");
    expect((await commit(d, W, b, { nonce: 0, chainNonce: 0, tx: tx(2), raw: "0x01", cost: 1 })).s).toBe("ok");
  });
  it("one that was sent keeps its place, however long it takes", async () => {
    await send(1, 0);
    expect((await reserve(d, opRef(id(2), S, 1n, "b"), limits(), Date.now() + 9 * LEASE_MS)).s).toBe("busy");
  });
});

describe("limits", () => {
  it("50 at once for the last 3 places: exactly 3 get in", async () => {
    const all = await Promise.all(Array.from({ length: 50 }, (_, i) => reserve(d, ref(i + 1), limits({ person: 3 }))));
    expect(all.filter((r) => r.s === "ok")).toHaveLength(3);
    expect(all.filter((r) => r.which === "person")).toHaveLength(47);
    expect(await people()).toBe(3);
  });
  it("the CELO budget is never passed", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => reserve(d, ref(i + 1), limits({ cost: 300_000, budget: 1_000_000 }))));
    expect(all.filter((r) => r.s === "ok")).toHaveLength(3);
    expect(await spent()).toBe(900_000);
    expect(all.find((r) => r.s === "over")?.which).toBe("budget");
  });
  it("the real cost replaces the reserved one, up or down, and big numbers stay exact", async () => {
    await d.put(keys.gwBudget(day), "149000000");
    await send(1, 0); await settle(d, W, day, 0, 123_456, "ok");
    expect(await spent()).toBe(149_123_456);
  });
  it("counters expire, and an expired one isn't revived below zero", async () => {
    await send(1, 0);
    expect(await d.ttl(keys.gwBudget(day))).toBeGreaterThan(80_000);
    await d.del(keys.gwBudget(day));
    await settle(d, W, day, 0, 10, "ok");
    expect(await d.get(keys.gwBudget(day))).toBeNull();
  });
  it("short-window rate counting", async () => {
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await overRate(d, "k", 3, 60));
    expect(r).toEqual([false, false, false, true]);
  });
});

describe("the gas wallet's nonces", () => {
  it("are never shared, skipped or left empty when many are sent at once", async () => {
    const one = async (i: number) => {
      await reserve(d, ref(i), limits());
      let nonce = await nextNonce(d, W);
      for (;;) {
        const r = await commit(d, W, ref(i), { nonce, chainNonce: 0, tx: tx(i), raw: "0x01", cost: 1 });
        if (r.s === "ok") return nonce;
        expect(r.s).toBe("retry");
        nonce = r.next!;
      }
    };
    const used = await Promise.all(Array.from({ length: 25 }, (_, i) => one(i + 1)));
    expect([...used].sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, i) => i));
    expect((await waiting(d, W)).map((w) => w.nonce)).toEqual(Array.from({ length: 25 }, (_, i) => i));
  });
  it("follow the chain when it's ahead (first use, or storage was cleared)", async () => {
    await reserve(d, ref(1), limits());
    expect(await commit(d, W, ref(1), { nonce: 0, chainNonce: 9, tx: tx(1), raw: "0x01", cost: 1 })).toEqual({ s: "retry", next: 9 });
    expect((await commit(d, W, ref(1), { nonce: 9, chainNonce: 9, tx: tx(1), raw: "0x01", cost: 1 })).s).toBe("ok");
    expect(await nextNonce(d, W)).toBe(10);
  });
  it("the last one, refused by the nodes, is simply used again", async () => {
    await send(1, 0); await send(2, 1);
    expect((await takeBack(d, W, 1, tx(2))).s).toBe("ok");
    expect(await nextNonce(d, W)).toBe(1);
    expect(await lookUp(d, id(2))).toBeNull();
    expect(await spent()).toBe(100_000);
    expect((await waiting(d, W)).map((w) => w.nonce)).toEqual([0]);
  });
  it("one refused in the middle becomes a gap to fill, and closes if the later ones go too", async () => {
    await send(1, 0); await send(2, 1); await send(3, 2);
    await takeBack(d, W, 1, tx(2));
    expect(await nextNonce(d, W)).toBe(3);
    expect((await waiting(d, W)).find((w) => w.nonce === 1)).toMatchObject({ void: true, all: [] });
    await takeBack(d, W, 2, tx(3));
    expect(await nextNonce(d, W)).toBe(1);
    expect((await takeBack(d, W, 1, tx(2))).s).toBe("gone"); // repeating it does no harm
  });
  it("isn't taken back once another version of it has been sent", async () => {
    await send(1, 0);
    await replace(d, W, 0, tx(1), tx(50), "0x02", false);
    expect((await takeBack(d, W, 0, tx(1))).s).toBe("gone");
    expect((await takeBack(d, W, 0, tx(50))).s).toBe("gone");
    expect((await lookUp(d, id(1)))).toMatchObject({ st: "sent", tx: tx(50) });
    expect((await waiting(d, W))[0].all).toEqual([tx(1), tx(50)]);
  });
  it("a gap filled with an empty transaction is counted as empty, at its real cost", async () => {
    await send(1, 0); await send(2, 1); await takeBack(d, W, 0, tx(1));
    expect((await replace(d, W, 0, "", tx(60), "0x03", true)).s).toBe("ok");
    expect((await waiting(d, W))[0]).toMatchObject({ nonce: 0, empty: true, tx: tx(60) });
    await settle(d, W, day, 0, 5_000, "empty");
    expect(await d.hget(keys.gwStats(day), "empty")).toBe("1");
    expect(await d.hget(keys.gwStats(day), "spent")).toBe("5000");
  });
  it("a refusal that comes late isn't acted on: healing may have sent it again by then", async () => {
    await send(1, 0);
    expect((await takeBack(d, W, 0, tx(1), Date.now() + 11_500)).s).toBe("gone");
    expect((await lookUp(d, id(1)))?.st).toBe("sent");
  });
  it("a request replaced by an empty transaction is dead, so the app stops waiting for it", async () => {
    await send(1, 0); await replace(d, W, 0, tx(1), tx(61), "0x03", true);
    await settle(d, W, day, 0, 5_000, "empty");
    expect((await cancel(d, ref(1))).s).toBe("dead");
    expect(await spent()).toBe(5_000);
  });
  it("one whose nonce was used by something else is dead: our transaction can't run any more", async () => {
    await send(1, 0); await settle(d, W, day, 0, 0, "lost");
    expect((await cancel(d, ref(1))).s).toBe("dead");
  });
  it("an earlier version was the one mined: that's the one we point the app to", async () => {
    await send(1, 0);
    expect((await replace(d, W, 0, tx(1), tx(50), "0x02", false)).s).toBe("ok");
    expect((await lookUp(d, ref(1).id))?.tx).toBe(tx(50));
    await settle(d, W, day, 0, 10, "failed", tx(1));
    expect(await cancel(d, ref(1))).toEqual({ s: "sent", tx: tx(1) });
  });
  it("a settled nonce is never marked as a gap, even if a node is running behind", async () => {
    await send(1, 0); await send(2, 1);
    await settle(d, W, day, 1, 10, "ok"); await settle(d, W, day, 0, 10, "ok");
    await fill(d, W, 0); await fill(d, W, 1);
    expect(await waiting(d, W)).toEqual([]);
  });
  it("a nonce storage forgot is marked, but only if it was handed out", async () => {
    await d.put(keys.gwNext(W), "5");
    await fill(d, W, 4); await fill(d, W, 5);
    expect((await waiting(d, W)).map((w) => [w.nonce, w.void])).toEqual([[4, true]]);
  });
});
