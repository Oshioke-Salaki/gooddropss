// End to end, through the real route handlers, the real referral ledger, the
// real onCredited hook, the real invite-bonus rules, the real payout loop and
// the real G$ circulated sum. Stand-ins: Redis (in memory), the chain and
// indexer (who is verified, who has played) and the reward wallet (records
// transfers instead of sending them).

import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { privateKeyToAccount } from "viem/accounts";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { keys } from "@/lib/redis";
import { referralAcceptMessage } from "@/lib/referral";

const G = 10n ** 18n;
const state = vi.hoisted(() => ({
  redis: null as unknown,
  verified: new Set<string>(),
  played: new Map<string, number>(),
  sent: [] as { to: string; wei: bigint }[],
  walletG: 1_000_000n,
  failNext: false,
}));

vi.mock("@/lib/redis", async (orig) => ({ ...(await orig<typeof import("@/lib/redis")>()), getRedis: () => state.redis }));
vi.mock("@/lib/identityRoot", () => ({
  resolveIdentityRoot: async (a: string) => a.toLowerCase(),
  resolveIdentityRootStrict: async (a: string) => a.toLowerCase(),
  isVerifiedHuman: async (a: string) => state.verified.has(a.toLowerCase()),
}));
vi.mock("@/lib/subgraph", () => ({
  fetchHasActivity: async (a: string) => state.played.has(a.toLowerCase()),
  fetchFirstActivityAt: async (l: string[]) => {
    const t = l.map((a) => state.played.get(a.toLowerCase())).filter((x): x is number => x !== undefined);
    return t.length ? Math.min(...t) : null;
  },
}));
vi.mock("@/lib/rewardSender", () => ({
  rewardSender: () => ({
    balance: async () => state.walletG * G,
    transfer: async (to: string, wei: bigint) => {
      if (state.failNext) { state.failNext = false; throw new Error("rpc down"); }
      state.walletG -= wei / G; state.sent.push({ to: to.toLowerCase(), wei }); return `0xtx${state.sent.length}`;
    },
  }),
}));
// The classic referral competition's payer reads the chain; it isn't under test here.
vi.mock("@/lib/refPayout", () => ({ tryRefPayout: async () => {} }));
vi.mock("@/lib/firstDropServer", () => ({ tryFirstDropPayout: async () => {} }));
vi.mock("@/lib/welcomeServer", () => ({ reclaimExpiredChests: async () => ({ reclaimed: 0 }) }));

const { POST: ACCEPT } = await import("@/app/api/referral/route");
const { GET: BOARD } = await import("@/app/api/comp/invite-bonus/route");
const { GET: SWEEP } = await import("@/app/api/cron/referrals/route");
const { autoRewardsG } = await import("@/lib/circulation");
const { INVITE_BONUS_DEFAULT } = await import("@/lib/inviteBonus");
const { COMP_DEFAULT } = await import("@/lib/competition");

const friend = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const friend2 = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
const INVITER = "0x00000000000000000000000000000000000000aa";
const me = friend.address.toLowerCase();

let fake: FakeRedis;
const now = () => Math.floor(Date.now() / 1000);

function req(url: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) {
  return new NextRequest(`https://gooddrops.xyz${url}`, {
    method: init?.method ?? "GET",
    headers: { "content-type": "application/json", "x-real-ip": "1.2.3.4", ...(init?.headers ?? {}) },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
}
async function accept(signer = friend, referrer = INVITER) {
  const ts = Date.now();
  const signature = await signer.signMessage({ message: referralAcceptMessage(referrer, ts) });
  return (await ACCEPT(req("/api/referral", { method: "POST", body: { referrer, signature, timestamp: ts } }))).json();
}
const qualify = (a: string) => { state.verified.add(a.toLowerCase()); state.played.set(a.toLowerCase(), now()); };

beforeEach(async () => {
  fake = new FakeRedis(); fake.clock = Date.now(); state.redis = fake;
  state.verified.clear(); state.played.clear(); state.sent = []; state.walletG = 1_000_000n; state.failNext = false;
  // Both competitions open now (the live config in Redis wins over the defaults).
  await fake.set(keys.ibConfig(), { ...INVITE_BONUS_DEFAULT, id: "e2e-ib", startsAt: now() - 60, endsAt: now() + 3600 });
  await fake.set(keys.compConfig(), { ...COMP_DEFAULT, id: "e2e-points", startsAt: now() - 60, endsAt: now() + 3600 });
  // What's already been paid in real life, so the total sits above its safety floor.
  await fake.set(keys.refPotSpent("referrals-2026-11-24"), (600_000n * G).toString());
  process.env.CRON_SECRET = "s";
});

describe("a friend joins through an invite", () => {
  it("is welcomed with 6,000 G$ from GoodCash the moment the invite counts, and G$ circulated rises by 6,000", async () => {
    const before = await autoRewardsG();
    qualify(me);
    const r = await accept();
    expect(r).toMatchObject({ status: "credited", referrer: INVITER, bonusG: 6_000, bonusFrom: "GoodCash" });
    expect(state.sent).toEqual([{ to: me, wei: 6_000n * G }]);
    expect(await autoRewardsG()).toBe(before + 6_000);

    const board = await (await BOARD(req(`/api/comp/invite-bonus?address=${INVITER}`))).json();
    expect(board).toMatchObject({ ok: true, phase: "live", config: { bonusG: 6_000, sponsor: "GoodCash" } });
    expect(board.stats).toMatchObject({ slots: 25, slotsUsed: 1, referrals: 1, referrers: 1, paidWei: (6_000n * G).toString() });
    expect(board.participants[0]).toMatchObject({ root: INVITER, count: 1, welcomed: 1, rank: 1 });
    expect(board.participants[0].invitees[0]).toMatchObject({ root: me, bonus: "paid" });
    expect(board.you).toMatchObject({ rank: 1, count: 1 });

    const mine = await (await BOARD(req(`/api/comp/invite-bonus?address=${me}`))).json();
    expect(mine.you).toMatchObject({ bonus: "paid", rank: null });
    // And the inviter is in the points competition too.
    expect(fake.members(keys.compReferrers("e2e-points"))).toEqual([INVITER]);
  });

  it("asking again never pays twice", async () => {
    qualify(me);
    await accept();
    const again = await accept();
    expect(again.status).toBe("already");
    expect(state.sent).toHaveLength(1);
  });

  it("waits until they verify and play, then the 10-minute sweep counts and pays it", async () => {
    expect(await accept()).toMatchObject({ status: "waiting", reason: "verify" });
    expect(state.sent).toEqual([]);
    qualify(me);
    const sweep = await (await SWEEP(req("/api/cron/referrals", { headers: { authorization: "Bearer s" } }))).json();
    expect(sweep).toMatchObject({ ok: true });
    expect(sweep.tally.credited).toBe(1);
    expect(state.sent).toEqual([{ to: me, wei: 6_000n * G }]);
  });

  it("when the reward wallet is short the welcome waits, and the sweep pays it once refilled", async () => {
    state.walletG = 100n;
    qualify(me);
    expect(await accept()).toMatchObject({ status: "credited", bonusG: 6_000 });
    expect(state.sent).toEqual([]);
    const before = await autoRewardsG();
    state.walletG = 10_000n;
    await SWEEP(req("/api/cron/referrals", { headers: { authorization: "Bearer s" } }));
    expect(state.sent).toEqual([{ to: me, wei: 6_000n * G }]);
    expect(await autoRewardsG()).toBe(before + 6_000);
  });

  it("a failed send is retried by the sweep, and only counted in G$ circulated once it's sent", async () => {
    state.failNext = true;
    qualify(me);
    const before = await autoRewardsG();
    await accept();
    expect(state.sent).toEqual([]);
    expect(await autoRewardsG()).toBe(before);
    await SWEEP(req("/api/cron/referrals", { headers: { authorization: "Bearer s" } }));
    expect(state.sent).toHaveLength(1);
    expect(await autoRewardsG()).toBe(before + 6_000);
  });

  it("someone who already played before the invite gets nothing (only new people)", async () => {
    state.verified.add(me); state.played.set(me, now() - 30 * 86_400);
    expect(await accept()).toMatchObject({ status: "rejected", reason: "notNew" });
    expect(state.sent).toEqual([]);
  });

  it("you can't welcome yourself", async () => {
    qualify(me);
    expect(await accept(friend, me)).toMatchObject({ status: "rejected", reason: "self" });
    expect(state.sent).toEqual([]);
  });

  it("after the window closes, a referral still counts but brings no welcome", async () => {
    await fake.set(keys.ibConfig(), { ...INVITE_BONUS_DEFAULT, id: "e2e-ib", startsAt: now() - 7200, endsAt: now() - 60 });
    qualify(me);
    const r = await accept();
    expect(r.status).toBe("credited");
    expect(r.bonusG).toBeUndefined();
    expect(state.sent).toEqual([]);
  });

  it("when all 25 spots are gone, the next friend is told nothing about a welcome and nothing is sent", async () => {
    await fake.set(keys.ibUsed("e2e-ib"), 25);
    qualify(friend2.address);
    const r = await accept(friend2);
    expect(r.status).toBe("credited");
    expect(r.bonusG).toBeUndefined();
    expect(state.sent).toEqual([]);
    const s = await (await BOARD(req("/api/comp/invite-bonus?summary=1"))).json();
    expect(s).toMatchObject({ phase: "ended", spotsLeft: 0 });
  });

  it("the invite sheet's summary offers the welcome while spots remain", async () => {
    const s = await (await BOARD(req("/api/comp/invite-bonus?summary=1"))).json();
    expect(s).toMatchObject({ ok: true, phase: "live", spotsLeft: 25, config: { bonusG: 6_000, sponsor: "GoodCash" } });
  });
});
