// The real onCredited hook: a referral that counts enrols the referrer, gives
// the invitee their sponsored welcome (inside the window, with their own wallet),
// and starts the payout. Only Redis, the chain and the payers are stand-ins.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeRedis } from "@/lib/testing/fakeRedis";

const box = vi.hoisted(() => ({ fake: null as unknown, paid: [] as string[] }));
vi.mock("@/lib/redis", async (orig) => ({ ...(await orig<typeof import("@/lib/redis")>()), getRedis: () => box.fake }));
vi.mock("@/lib/refPayout", () => ({ tryRefPayout: async () => { box.paid.push("ref"); } }));
vi.mock("@/lib/inviteBonusServer", () => ({ tryInviteBonusPayout: async () => { box.paid.push("ib"); } }));
vi.mock("@/lib/identityRoot", () => ({ resolveIdentityRootStrict: async (a: string) => a, isVerifiedHuman: async () => true }));
vi.mock("@/lib/subgraph", () => ({ fetchHasActivity: async () => true, fetchFirstActivityAt: async () => null }));

import { keys } from "@/lib/redis";
import { ledgerDeps } from "./referralDeps";
import { COMP_DEFAULT, REF_COMP_DEFAULT } from "./competition";
import { INVITE_BONUS_DEFAULT, inviteBonusUsed } from "./inviteBonus";
import type { Redis } from "@upstash/redis";

const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const ACCT = a(0xacc), INV = a(0x1), WALLET = a(0x11);
const IN = INVITE_BONUS_DEFAULT.startsAt + 100;
let fake: FakeRedis;
beforeEach(() => { fake = new FakeRedis(); fake.clock = Date.now(); box.fake = fake; box.paid = []; });

const credit = (over: Partial<{ at: number; inviteeWallet: string | undefined; inviteeRoot: string }> = {}) =>
  ledgerDeps().onCredited!({ account: ACCT, inviteeRoot: INV, inviteeWallet: WALLET, referrerWallet: ACCT, at: IN, ...over });

describe("onCredited", () => {
  it("in the window: enrols the referrer in the points season and the invite bonus, queues the welcome, pays it", async () => {
    const r = await credit();
    expect(r).toEqual({ bonusG: 6_000, bonusFrom: "GoodCash" });
    expect(fake.members(keys.compReferrers(COMP_DEFAULT.id))).toEqual([ACCT]);
    expect(fake.members(keys.compReferrers(INVITE_BONUS_DEFAULT.id))).toEqual([ACCT]);
    expect(fake.members(keys.compReferrers(REF_COMP_DEFAULT.id))).toEqual([]); // that season is over
    expect(await fake.get(keys.ibRecord(INVITE_BONUS_DEFAULT.id, INV))).toMatchObject({ wallet: WALLET, status: "owed", referrer: ACCT });
    // The welcome is sent first, then the referral prizes: one sender at a time.
    expect(box.paid).toEqual(["ib", "ref"]);
  });

  it("outside the window: no welcome, nothing queued", async () => {
    expect(await credit({ at: INVITE_BONUS_DEFAULT.endsAt + 1 })).toBeUndefined();
    expect(await inviteBonusUsed(fake as unknown as Redis, INVITE_BONUS_DEFAULT)).toBe(0);
    expect(box.paid).toEqual(["ref"]);
  });

  it("without the invitee's own wallet it never guesses where to pay", async () => {
    expect(await credit({ inviteeWallet: undefined })).toBeUndefined();
    expect(await inviteBonusUsed(fake as unknown as Redis, INVITE_BONUS_DEFAULT)).toBe(0);
  });

  it("the 26th person gets nothing once the 150,000 G$ pot is spoken for", async () => {
    for (let i = 0; i < 25; i++) expect(await credit({ inviteeRoot: a(1000 + i) })).toMatchObject({ bonusG: 6_000 });
    expect(await credit({ inviteeRoot: a(2000) })).toBeUndefined();
    expect(await inviteBonusUsed(fake as unknown as Redis, INVITE_BONUS_DEFAULT)).toBe(25);
  });

  it("the sweep (payout off) queues the welcome but leaves sending to the end of its run", async () => {
    const r = await ledgerDeps({ payout: false }).onCredited!({ account: ACCT, inviteeRoot: INV, inviteeWallet: WALLET, referrerWallet: ACCT, at: IN });
    expect(r).toMatchObject({ bonusG: 6_000 });
    expect(box.paid).toEqual([]);
  });
});
