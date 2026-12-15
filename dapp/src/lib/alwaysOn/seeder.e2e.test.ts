// The engine and the real chain adapter against the real GoodDrops contract on
// a local Hardhat chain. Skipped unless AON_E2E points at the deploy output:
//
//   (contracts) npx hardhat node --port 8547
//   (contracts) OUT=/tmp/aon.json npx hardhat run <deploy script> --network localhost
//   (dapp)      AON_E2E=/tmp/aon.json npx vitest run src/lib/alwaysOn/seeder.e2e.test.ts
//
// The deploy script deploys MockERC20, the GoodDrops proxy and TestMulticall3,
// mints 50,000 to the sponsor and approves 20,000 to the seeding wallet.
// Unlocked Hardhat accounts sign; no keys are involved.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { createPublicClient, createTestClient, createWalletClient, http, erc20Abi, type PublicClient } from "viem";
import { hardhat } from "viem/chains";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { SeederChain } from "@/lib/alwaysOn/seeder";
import { runEngine, type Facts } from "@/lib/alwaysOn/engine";
import { aonKeys, type Kv } from "@/lib/alwaysOn/store";
import { DEFAULTS, type AonCampaign } from "@/lib/alwaysOn/config";
import { fromJson, held, live, WEI } from "@/lib/alwaysOn/ledger";
import { rng, type Candidate } from "@/lib/alwaysOn/placement";
import { GOOD_DROPS_ABI } from "@/lib/contracts";

type Env = { rpc: string; gToken: `0x${string}`; goodDrops: `0x${string}`; multicall: `0x${string}`; seeder: `0x${string}`; sponsor: `0x${string}`; hunter: `0x${string}` };
const E: Env | null = process.env.AON_E2E ? JSON.parse(fs.readFileSync(process.env.AON_E2E, "utf8")) : null;

const GRID: Candidate[] = [];
for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) GRID.push({ kind: "place", lat: 9.07 + i * 0.00225, lng: 7.47 + j * 0.00225, name: `Spot ${i}-${j}` });

describe.skipIf(!E)("always-on engine on the real contract", () => {
  it("places, takes back, reuses and refunds, with the records matching the chain at every step", async () => {
    const env = E!;
    const transport = http(env.rpc);
    const pub = createPublicClient({ chain: hardhat, transport }) as PublicClient;
    const test = createTestClient({ chain: hardhat, mode: "hardhat", transport });
    const wallet = createWalletClient({ chain: hardhat, transport, account: env.seeder });
    const hunter = createWalletClient({ chain: hardhat, transport, account: env.hunter });
    const chain = new SeederChain({ address: env.seeder, wallet, pub, gToken: env.gToken, goodDrops: env.goodDrops, multicallAddress: env.multicall });

    const redis = new FakeRedis();
    const kv = redis as unknown as Kv;
    const sponsor = env.sponsor.toLowerCase();
    const c: AonCampaign = {
      ...DEFAULTS, id: "e2e1", sponsor, status: "active", name: "E2E", description: "",
      areas: [{ kind: "circle", lat: 9.078, lng: 7.478, radiusM: 3000, label: "Wuse" }],
      minDropG: 50, maxDropG: 50, dailyCapG: 2000, maxLive: 20, dropHours: 24,
      createdAt: 1, updatedAt: 1,
    };
    await kv.set(aonKeys.campaign(c.id), c);
    await kv.sadd(aonKeys.index(), c.id);
    const facts: Facts = { liveDrops: async () => [], candidates: async () => GRID, cellStatus: async () => new Map(), seederDrops: async () => [] };
    let seed = 11;
    const run = async () => {
      const r = await runEngine({ kv, chain, facts, runEveryMin: 10, rand: rng(seed++) });
      if (!r.ran) throw new Error("busy");
      return r.health;
    };
    const bal = (a: `0x${string}`) => pub.readContract({ address: env.gToken, abi: erc20Abi, functionName: "balanceOf", args: [a] });
    const START = 50_000n * WEI;
    const check = async () => {
      const t = fromJson(await kv.get(aonKeys.totals(c.id)));
      const [s, sd, gd, h] = await Promise.all([bal(env.sponsor), bal(env.seeder), bal(env.goodDrops), bal(env.hunter)]);
      expect(s + sd + gd + h).toBe(START);
      expect(held(t)).toBe(sd);
      expect(live(t)).toBe(gd);
      expect(t.claimed).toBe(h);
      return t;
    };

    // Monday 21 Dec 2026, 12:00 in Lagos.
    await test.setNextBlockTimestamp({ timestamp: BigInt(Date.UTC(2026, 11, 21, 11, 0) / 1000) });
    await test.mine({ blocks: 1 });

    const h1 = await run();
    expect(h1.ready).toBe(true);
    expect(h1.campaigns.e2e1.plan).toBe("seed");
    const count1 = Number(await pub.readContract({ address: env.goodDrops, abi: GOOD_DROPS_ABI, functionName: "dropCount" }));
    expect(count1).toBeGreaterThan(0);
    const first = (await pub.readContract({ address: env.goodDrops, abi: GOOD_DROPS_ABI, functionName: "getDrop", args: [1n] })) as unknown as { hint: string; lat: number; dropper: string; amount: bigint };
    expect(first.hint).toBe("[C:e2e1]Somewhere in Wuse");
    expect(first.dropper.toLowerCase()).toBe(env.seeder.toLowerCase());
    expect(first.amount).toBe(50n * WEI);
    expect(Math.abs(Number(first.lat) - 9_078_000)).toBeLessThan(20_000); // inside the area, in millionths
    const t1 = await check();
    expect(t1.pulled).toBe(2000n * WEI); // one pull for the rest of the day's limit

    // A hunter finds drop 1; everything else expires.
    await hunter.writeContract({ address: env.goodDrops, abi: GOOD_DROPS_ABI, functionName: "claim", args: [1n] });
    await test.increaseTime({ seconds: 25 * 3600 });
    await test.mine({ blocks: 1 });

    const h2 = await run();
    expect(h2.ready).toBe(true);
    const t2 = await check();
    expect(t2.claimed).toBe(50n * WEI);
    expect(t2.reclaimed).toBe(BigInt(count1 - 1) * 50n * WEI);
    expect(t2.pulled).toBeLessThanOrEqual(4000n * WEI); // at most one pull a day

    // The sponsor withdraws: drops come back and everything not won goes home.
    await kv.set(aonKeys.campaign(c.id), { ...c, status: "ended" });
    await run();
    await test.increaseTime({ seconds: 25 * 3600 });
    await test.mine({ blocks: 1 });
    await run();
    const t3 = await check();
    expect(held(t3)).toBe(0n);
    expect(live(t3)).toBe(0n);
    expect(await bal(env.sponsor)).toBe(START - 50n * WEI);
    expect(await redis.get(aonKeys.pending())).toBeNull();
  }, 120_000);
});
