// G$ circulated end to end: what the app SENDS shows up in the total, live,
// and nothing that wasn't sent ever does.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Redis } from "@upstash/redis";
import { FakeRedis } from "@/lib/testing/fakeRedis";

const box = vi.hoisted(() => ({ fake: null as unknown }));
vi.mock("@/lib/redis", async (orig) => ({ ...(await orig<typeof import("@/lib/redis")>()), getRedis: () => box.fake }));

import { keys } from "@/lib/redis";
import { autoRewardsG } from "./circulation";
import { INVITE_BONUS_DEFAULT, registerInviteBonus, runInviteBonusPayout } from "./inviteBonus";
import { runFirstDropPayout } from "./firstDrop";

const G = 10n ** 18n;
const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
let fake: FakeRedis;
let redis: Redis;
beforeEach(() => { fake = new FakeRedis(); fake.clock = Date.now(); box.fake = fake; redis = fake as unknown as Redis; });

describe("G$ circulated, live", () => {
  it("rises by exactly each invite welcome the moment it is sent, and not for one that failed", async () => {
    const cfg = { ...INVITE_BONUS_DEFAULT, id: "circ-ib" };
    await fake.set(keys.refPotSpent("referrals-2026-11-24"), (600_000n * G).toString());
    await fake.set(keys.firstDropPaidG(), 54_000);
    const before = await autoRewardsG();
    expect(before).toBe(654_000);

    const at = cfg.startsAt + 1;
    await registerInviteBonus(redis, cfg, { inviteeRoot: a(1), wallet: a(11), referrer: a(99), at });
    await registerInviteBonus(redis, cfg, { inviteeRoot: a(2), wallet: a(12), referrer: a(99), at: at + 1 });
    expect(await autoRewardsG()).toBe(before); // owed is not sent

    let n = 0;
    await runInviteBonusPayout(redis, {
      balance: async () => 10n ** 30n,
      transfer: async (to) => { if (to === a(12)) throw new Error("rpc down"); return `0x${++n}`; },
    }, "lock", cfg);
    expect(await autoRewardsG()).toBe(before + 6_000);

    await runInviteBonusPayout(redis, { balance: async () => 10n ** 30n, transfer: async () => `0x${++n}` }, "lock", cfg);
    expect(await autoRewardsG()).toBe(before + 12_000);
  });

  it("adds every run's welcomes together, beside first-drop bonuses and referral payouts", async () => {
    await fake.set(keys.ibPaidG("run-a"), 150_000);
    await fake.set(keys.ibPaidG("run-b"), 6_000);
    await fake.set(keys.firstDropPaidG(), 200_000);
    await fake.set(keys.refPotSpent("r"), (100_000n * G).toString());
    expect(await autoRewardsG()).toBe(456_000);
  });

  it("a first-drop bonus still counts after the payout engine was shared", async () => {
    await fake.set(keys.refPotSpent("r"), (500_000n * G).toString());
    await fake.set(keys.firstDrop(a(5)), JSON.stringify({ root: a(5), wallet: a(6), dropId: "1", at: 1, status: "owed" }));
    await fake.zadd(keys.firstDropOwed(), { score: 1, member: a(5) });
    const before = await autoRewardsG();
    await runFirstDropPayout(redis, { balance: async () => 10n ** 30n, transfer: async () => "0x1" }, "lock");
    expect(await autoRewardsG()).toBe(before + 200);
  });
});
