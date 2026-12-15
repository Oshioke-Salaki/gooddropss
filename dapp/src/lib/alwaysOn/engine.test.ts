import { describe, it, expect } from "vitest";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { FakeChain } from "@/lib/alwaysOn/fakeChain";
import { runEngine, batchHint, RECLAIM_GRACE_S, type Facts } from "@/lib/alwaysOn/engine";
import { aonKeys, readLog, type Health, type Kv, type PendingOp } from "@/lib/alwaysOn/store";
import { DEFAULTS, type AonCampaign } from "@/lib/alwaysOn/config";
import { fromJson, held, live, toWei, WEI } from "@/lib/alwaysOn/ledger";
import { rng, type Candidate } from "@/lib/alwaysOn/placement";

const MON_NOON = Date.UTC(2026, 11, 14, 11, 0) / 1000; // Monday 12:00 in Lagos
const SPONSOR = "0xa11ce00000000000000000000000000000000003";
const CLAIMER = "0xc1a1";
const START = toWei(50_000);

// 144 named places on a ~250 m grid around Wuse, Abuja.
const GRID: Candidate[] = [];
for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
  GRID.push({ kind: "place", lat: 9.07 + i * 0.00225, lng: 7.47 + j * 0.00225, name: `Spot ${i}-${j}` });
}
const WUSE = { kind: "circle" as const, lat: 9.078, lng: 7.478, radiusM: 3000, label: "Wuse" };

async function setup(over: Partial<AonCampaign> = {}, extra: AonCampaign[] = []) {
  const redis = new FakeRedis();
  const kv = redis as unknown as Kv;
  const chain = new FakeChain();
  chain.t = MON_NOON;
  chain.give(SPONSOR, START);
  chain.allow.set(SPONSOR, toWei(20_000));
  const c: AonCampaign = {
    ...DEFAULTS, id: "aon1", sponsor: SPONSOR, status: "active", name: "Test", description: "",
    areas: [WUSE], createdAt: 1, updatedAt: 1, ...over,
  };
  for (const x of [c, ...extra]) {
    await kv.set(aonKeys.campaign(x.id), x);
    await kv.sadd(aonKeys.index(), x.id);
  }
  const factCalls: string[] = [];
  const facts: Facts = {
    liveDrops: async () => { factCalls.push("live"); return [...chain.drops.values()].filter((d) => d.status === 0); },
    candidates: async () => { factCalls.push("cand"); return GRID; },
    cellStatus: async () => { factCalls.push("cells"); return new Map(); },
    seederDrops: async () => { factCalls.push("seeder"); return chain.seederDrops(); },
  };
  let seed = 7;
  const run = async () => {
    const r = await runEngine({ kv, chain, facts, runEveryMin: 10, rand: rng(seed++) });
    if (!r.ran) throw new Error("busy");
    return r.health;
  };
  const totals = async (id = "aon1") => fromJson(await kv.get(aonKeys.totals(id)));
  const pending = () => kv.get<PendingOp>(aonKeys.pending());
  /** No G$ made or lost, and the records match the chain (single-campaign setups). */
  const balanced = async () => {
    const t = await totals();
    expect(chain.g(SPONSOR) + chain.g(chain.seeder) + chain.g(chain.contract) + chain.g(CLAIMER)).toBe(START);
    expect(held(t)).toBe(chain.g(chain.seeder));
    expect(live(t)).toBe(chain.locked());
    expect(t.claimed).toBe(chain.g(CLAIMER));
    expect(t.pulled - t.refunded).toBe(START - chain.g(SPONSOR));
  };
  return { redis, kv, chain, c, run, totals, pending, balanced, factCalls };
}

const ids = (chain: FakeChain, status = 0) => [...chain.drops].filter(([, d]) => d.status === status).map(([id]) => id);

describe("always-on engine", () => {
  it("places today's share inside the area, pulling the day's limit in one transaction", async () => {
    const s = await setup();
    const h = await s.run();
    expect(h.ready).toBe(true);
    expect(h.campaigns.aon1.plan).toBe("seed");
    const placed = ids(s.chain);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed.length).toBeLessThanOrEqual(20);
    for (const id of placed) {
      const d = s.chain.drops.get(id)!;
      expect(d.hint).toBe("[C:aon1]Somewhere in Wuse");
      expect(d.expiry).toBe(MON_NOON + 24 * 3600);
    }
    // One pull for the rest of today (2,000 G$ limit); what wasn't placed waits in the seeding wallet.
    expect(s.chain.calls.filter((c) => c === "pull")).toHaveLength(1);
    expect((await s.totals()).pulled).toBe(toWei(2000));
    // Today's pace: by 12:10 at most 4h10m/12h of 2000 G$.
    expect(Number(s.chain.locked() / WEI)).toBeLessThanOrEqual(Math.floor(2000 * (250 / 720)));
    expect(await s.pending()).toBeNull();
    await s.balanced();
  });

  it("does nothing more until the next share is due, and reads no map data then", async () => {
    const s = await setup({ maxLive: 50, minDropG: 100, maxDropG: 100 });
    await s.run();
    expect(s.chain.calls.filter((c) => c === "pull")).toHaveLength(1);
    const before = s.chain.drops.size;
    s.chain.calls = []; s.factCalls.length = 0;
    const h = await s.run();
    expect(s.chain.drops.size).toBe(before);
    expect(h.campaigns.aon1.plan).toBe("on-pace");
    expect(s.factCalls.filter((f) => f !== "seeder")).toEqual([]); // the hourly look for untracked drops may run
    expect(s.chain.calls).not.toContain("funds");
    expect(s.chain.calls.filter((c) => ["pull", "create", "reclaim", "refund"].includes(c))).toEqual([]);
  });

  it("a whole day at the real cadence: one pull, a few full batches, ends on the daily limit", async () => {
    const s = await setup({ maxLive: 100 });
    s.chain.t = Date.UTC(2026, 11, 14, 7, 0) / 1000; // 08:00 in Lagos
    const sizes: number[] = [];
    for (let k = 0; k < 72; k++) {
      const before = s.chain.drops.size;
      await s.run();
      if (s.chain.drops.size > before) sizes.push(s.chain.drops.size - before);
      s.chain.t += 600;
    }
    const placedG = Number(s.chain.locked() / WEI);
    expect(placedG).toBeLessThanOrEqual(2000);
    expect(placedG).toBeGreaterThan(2000 - 100); // within one drop of the limit
    expect(s.chain.calls.filter((c) => c === "pull")).toHaveLength(1);
    // Every batch but the day's last is at least the floor.
    for (const n of sizes.slice(0, -1)) expect(n).toBeGreaterThanOrEqual(5);
    expect(sizes.length).toBeLessThanOrEqual(10);
    await s.balanced();
  });

  it("keeps drops apart from each other", async () => {
    const s = await setup({ dailyCapG: 100_000, maxLive: 60, maxDropG: 20 });
    await s.run();
    const ds = [...s.chain.drops.values()];
    for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
      const dLat = (ds[i].lat - ds[j].lat) * 111_320, dLng = (ds[i].lng - ds[j].lng) * 111_320 * Math.cos((9.07 * Math.PI) / 180);
      expect(Math.hypot(dLat, dLng)).toBeGreaterThan(120 - 2 * 35 - 1); // gap minus both nudges
    }
  });

  it("records claims as spend and takes back expired drops in one go, then reuses that G$", async () => {
    const s = await setup();
    await s.run();
    const [first, ...rest] = ids(s.chain);
    s.chain.claim(first, CLAIMER);
    s.chain.t += 24 * 3600 + RECLAIM_GRACE_S; // Tuesday 12:01: all others expired
    s.chain.calls = [];
    await s.run();
    expect(s.chain.drops.get(first)!.status).toBe(1);
    for (const id of rest) expect(s.chain.drops.get(id)!.status).toBe(2);
    expect(s.chain.calls.filter((c) => c === "reclaim")).toHaveLength(1);
    // The taken-back G$ funded today's batch before anything new was pulled.
    const t = await s.totals();
    expect(t.reclaimed).toBeGreaterThan(0n);
    expect(t.claimed).toBe(s.chain.g(CLAIMER));
    await s.balanced();
    const log = await readLog(s.kv, "aon1");
    expect(log.map((l) => l.kind)).toEqual(expect.arrayContaining(["pull", "create", "claimed", "reclaim"]));
  });

  it("finishes a batch whose run died after sending it, without counting it twice", async () => {
    const s = await setup();
    s.chain.faults.create = "diedAfter";
    const h1 = await s.run();
    expect(h1.ready).toBe(false);
    expect((await s.pending())?.tx).toBeTruthy();
    const onChain = ids(s.chain).length;
    expect(onChain).toBeGreaterThan(0);
    await s.run();
    expect(await s.pending()).toBeNull();
    expect(Number(live(await s.totals()) / WEI)).toBe(Number(s.chain.locked() / WEI));
    await s.run();
    await s.balanced();
  });

  it("finds a batch whose run died before saving the hash", async () => {
    const s = await setup();
    s.chain.faults.create = "diedBefore";
    const h1 = await s.run();
    expect(h1.ready).toBe(false);
    expect((await s.pending())?.tx).toBeUndefined();
    const h2 = await s.run();
    expect(await s.pending()).toBeNull();
    expect(h2.ready).toBe(true);
    await s.balanced();
    await s.run(); // the hourly look-again must not adopt them a second time
    await s.balanced();
  });

  it("waits for a slow transaction, then records it once it lands", async () => {
    const s = await setup();
    s.chain.faults.create = "stuck";
    await s.run();
    const p = (await s.pending())!;
    s.chain.calls = [];
    const h = await s.run();
    expect(h.blocked).toMatch(/Waiting/);
    expect(s.chain.calls.filter((c) => ["pull", "create"].includes(c))).toEqual([]);
    s.chain.mine(p.tx!);
    await s.run();
    expect(await s.pending()).toBeNull();
    await s.balanced();
  });

  it("forgets a transaction that never went out", async () => {
    const s = await setup();
    s.chain.faults.pull = "unsent";
    const h = await s.run();
    expect(await s.pending()).toBeNull();
    expect(s.chain.drops.size).toBe(0);
    expect(h.campaigns.aon1.plan).toBe("no-funds");
    await s.run();
    expect(s.chain.drops.size).toBeGreaterThan(0);
    await s.balanced();
  });

  it("stops moving money when a top-up went out without a record", async () => {
    const s = await setup();
    s.chain.faults.pull = "diedBefore";
    await s.run();
    s.chain.calls = [];
    const h = await s.run();
    expect(h.ready).toBe(false);
    expect(h.blocked).toMatch(/without a record/);
    expect(s.chain.calls.filter((c) => ["pull", "create", "reclaim", "refund"].includes(c))).toEqual([]);
  });

  it("moves on after a reverted transaction", async () => {
    const s = await setup();
    s.chain.faults.create = "revert";
    const h = await s.run();
    expect(await s.pending()).toBeNull();
    expect(h.campaigns.aon1.plan).toBe("send-failed");
    await s.balanced(); // the pulled G$ is held for the next batch
    expect(held(await s.totals())).toBeGreaterThan(0n);
    await s.run();
    expect(s.chain.drops.size).toBeGreaterThan(0);
    await s.balanced();
  });

  it("never invents a spot: an area with no known places waits, and pulls nothing", async () => {
    const s = await setup({ areas: [{ kind: "circle", lat: 6.45, lng: 3.39, radiusM: 1000, label: "Lagos Island" }] });
    const h = await s.run();
    expect(h.campaigns.aon1.plan).toBe("no-spots");
    expect(s.chain.calls).not.toContain("pull");
    expect(s.chain.drops.size).toBe(0);
  });

  it("takes nothing when the sponsor removed the approval", async () => {
    const s = await setup();
    s.chain.allow.set(SPONSOR, 0n);
    const h = await s.run();
    expect(h.campaigns.aon1.plan).toBe("no-funds");
    expect(s.chain.drops.size).toBe(0);
    expect(s.chain.calls).not.toContain("pull");
  });

  it("stops when the seeding wallet holds less than the records say", async () => {
    const s = await setup();
    s.chain.faults.create = "revert"; // leaves pulled G$ held
    await s.run();
    s.chain.bal.set(s.chain.seeder, 0n); // gone
    s.chain.calls = [];
    const h = await s.run();
    expect(h.ready).toBe(false);
    expect(h.blocked).toMatch(/less than the records/);
    expect(s.chain.calls.filter((c) => ["pull", "create", "reclaim", "refund"].includes(c))).toEqual([]);
  });

  it("a paused campaign keeps its G$ but still takes back expired drops", async () => {
    const s = await setup();
    await s.run();
    await s.kv.set(aonKeys.campaign("aon1"), { ...s.c, status: "paused" });
    s.chain.t += 25 * 3600;
    await s.run();
    expect(ids(s.chain)).toEqual([]);
    expect(s.chain.calls).not.toContain("refund");
    expect(held(await s.totals())).toBe(s.chain.g(s.chain.seeder));
    expect(s.chain.g(s.chain.seeder)).toBeGreaterThan(0n);
    await s.balanced();
  });

  it("a withdrawn campaign refunds everything not won, including drops that expire later", async () => {
    const s = await setup();
    await s.run();
    const [won] = ids(s.chain);
    s.chain.claim(won, CLAIMER);
    await s.kv.set(aonKeys.campaign("aon1"), { ...s.c, status: "ended" });
    await s.run(); // nothing held yet: all still on the map
    s.chain.t += 25 * 3600;
    await s.run(); // taken back, then refunded
    expect(s.chain.g(SPONSOR)).toBe(START - s.chain.g(CLAIMER));
    expect(held(await s.totals())).toBe(0n);
    await s.balanced();
  });

  it("one batch per area, each with its own clue", async () => {
    const north = { kind: "circle" as const, lat: 9.0855, lng: 7.4855, radiusM: 400, label: "North Gate" };
    const south = { kind: "circle" as const, lat: 9.0705, lng: 7.4705, radiusM: 400, label: "South Gate" };
    const s = await setup({ areas: [north, south], dailyCapG: 100_000, maxDropG: 20 });
    await s.run();
    const hints = new Set([...s.chain.drops.values()].map((d) => d.hint));
    expect(hints).toEqual(new Set(["[C:aon1]Somewhere in North Gate", "[C:aon1]Somewhere in South Gate"]));
    await s.balanced();
  });

  it("one run at a time", async () => {
    const s = await setup();
    await s.kv.set(aonKeys.lock(), "other", { nx: true, ex: 100 });
    const r = await runEngine({ kv: s.kv, chain: s.chain, facts: {} as Facts, runEveryMin: 10 });
    expect(r).toEqual({ ran: false, reason: "busy" });
    expect(s.chain.calls).toEqual([]);
  });

  it("touches no chain when there are no campaigns", async () => {
    const redis = new FakeRedis();
    const chain = new FakeChain();
    const r = await runEngine({ kv: redis as unknown as Kv, chain, facts: {} as Facts, runEveryMin: 10 });
    expect(r.ran).toBe(true);
    expect(chain.calls).toEqual([]);
    expect((r as { health: Health }).health.campaigns).toEqual({});
  });

  it("shares one take-back transaction across campaigns", async () => {
    const other: AonCampaign = { ...DEFAULTS, id: "aon2", sponsor: SPONSOR, status: "active", name: "Two", description: "", areas: [WUSE], createdAt: 2, updatedAt: 2 };
    const s = await setup({}, [other]);
    await s.run();
    const byC = new Set([...s.chain.drops.values()].map((d) => d.hint));
    expect(byC.size).toBe(2);
    await s.kv.set(aonKeys.campaign("aon1"), { ...s.c, status: "paused" });
    await s.kv.set(aonKeys.campaign("aon2"), { ...other, status: "paused" });
    s.chain.t += 25 * 3600;
    s.chain.calls = [];
    await s.run();
    expect(s.chain.calls.filter((c) => c === "reclaim")).toHaveLength(1);
    const t1 = await s.totals("aon1"), t2 = await s.totals("aon2");
    expect(held(t1) + held(t2)).toBe(s.chain.g(s.chain.seeder));
    expect(live(t1) + live(t2)).toBe(0n);
  });
});

describe("batchHint", () => {
  it("fits the contract's 200 bytes without splitting a character", () => {
    expect(batchHint("abc", "Wuse")).toBe("[C:abc]Somewhere in Wuse");
    const long = batchHint("abc", "Ọ̀yọ́ ".repeat(60));
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(200);
    expect(long.startsWith("[C:abc]Somewhere in ")).toBe(true);
    expect(long).not.toMatch(/�/);
  });
});
