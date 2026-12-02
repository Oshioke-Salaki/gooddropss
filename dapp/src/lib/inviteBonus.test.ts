import { describe, it, expect, beforeEach } from "vitest";
import type { Redis } from "@upstash/redis";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { keys } from "@/lib/redis";
import type { BonusSender } from "@/lib/bonusQueue";
import {
  INVITE_BONUS_DEFAULT, buildInviteBonusBoard, inviteBonusG, inviteBonusPhase, inviteBonusSlots,
  inviteBonusUsed, registerInviteBonus, runInviteBonusPayout,
  type InviteBonusConfig, type InviteBonusRecord,
} from "./inviteBonus";

const G = 10n ** 18n;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const REF = addr(0xfeed);
const LOCK = "lock";
const cfg: InviteBonusConfig = { ...INVITE_BONUS_DEFAULT, id: "test-ib" };
const IN = cfg.startsAt + 60;

let fake: FakeRedis;
let redis: Redis;
beforeEach(() => { fake = new FakeRedis(); fake.clock = Date.now(); redis = fake as unknown as Redis; });

function sender(balanceG: number, fail = new Set<string>()): BonusSender & { sent: { to: string; wei: bigint }[] } {
  let bal = BigInt(balanceG) * G;
  const sent: { to: string; wei: bigint }[] = [];
  return {
    sent,
    balance: async () => bal,
    transfer: async (to, wei) => {
      if (fail.has(to)) throw new Error("rpc down");
      bal -= wei; sent.push({ to, wei }); return `0xtx${sent.length}`;
    },
  };
}
const reg = (n: number, at = IN, wallet = addr(n + 1_000)) =>
  registerInviteBonus(redis, cfg, { inviteeRoot: addr(n), wallet, referrer: REF, at });

describe("the December run", () => {
  it("is 6,000 G$ each from a 150,000 G$ pot: 25 people, sponsored by GoodCash", () => {
    expect(inviteBonusG(INVITE_BONUS_DEFAULT)).toBe(6_000);
    expect(inviteBonusSlots(INVITE_BONUS_DEFAULT)).toBe(25);
    expect(BigInt(inviteBonusSlots(INVITE_BONUS_DEFAULT)) * BigInt(INVITE_BONUS_DEFAULT.perInviteWei)).toBeLessThanOrEqual(BigInt(INVITE_BONUS_DEFAULT.potWei));
    expect(INVITE_BONUS_DEFAULT.sponsor).toBe("GoodCash");
    expect(INVITE_BONUS_DEFAULT.endsAt).toBe(Math.floor(Date.parse("2026-12-12T00:00:00+01:00") / 1000));
  });

  it("is live in the window, and ends early once every spot is taken", () => {
    expect(inviteBonusPhase(cfg, cfg.startsAt - 1, 0)).toBe("upcoming");
    expect(inviteBonusPhase(cfg, cfg.startsAt, 0)).toBe("live");
    expect(inviteBonusPhase(cfg, cfg.startsAt, 24)).toBe("live");
    expect(inviteBonusPhase(cfg, cfg.startsAt, 25)).toBe("ended");
    expect(inviteBonusPhase(cfg, cfg.endsAt, 0)).toBe("ended");
  });
});

describe("registerInviteBonus", () => {
  it("queues the welcome to the invitee's own wallet", async () => {
    const r = await reg(1);
    expect(r.kind).toBe("owed");
    const rec = await fake.get<InviteBonusRecord>(keys.ibRecord(cfg.id, addr(1)));
    expect(rec).toMatchObject({ root: addr(1), wallet: addr(1_001), referrer: REF, status: "owed", at: IN });
    expect(fake.zmembers(keys.ibOwed(cfg.id))).toEqual([[addr(1), IN]]);
    expect(await inviteBonusUsed(redis, cfg)).toBe(1);
  });

  it("gives one welcome per person, however often it's asked", async () => {
    await reg(1);
    expect((await reg(1, IN + 5, addr(9_999))).kind).toBe("already");
    expect(await inviteBonusUsed(redis, cfg)).toBe(1);
    // The first wallet keeps it.
    expect((await fake.get<InviteBonusRecord>(keys.ibRecord(cfg.id, addr(1))))?.wallet).toBe(addr(1_001));
  });

  it("only counts referrals inside the window", async () => {
    expect((await reg(1, cfg.startsAt - 1)).kind).toBe("outside");
    expect((await reg(2, cfg.endsAt)).kind).toBe("outside");
    expect(await inviteBonusUsed(redis, cfg)).toBe(0);
    expect(fake.writes().filter((w) => w !== "get")).toEqual([]);
  });

  it("stops at exactly 25, and the 26th person is told the pot is gone", async () => {
    for (let i = 1; i <= 25; i++) expect((await reg(i)).kind).toBe("owed");
    expect((await reg(26)).kind).toBe("full");
    expect(await inviteBonusUsed(redis, cfg)).toBe(25);
    expect(fake.zmembers(keys.ibOwed(cfg.id))).toHaveLength(25);
  });

  it("never over-promises when many people count at the same moment", async () => {
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => reg(i + 1)));
    expect(results.filter((r) => r.kind === "owed")).toHaveLength(25);
    expect(results.filter((r) => r.kind === "full")).toHaveLength(15);
    expect(await inviteBonusUsed(redis, cfg)).toBe(25);
  });

  it("racing calls for the same person register once and keep the count right", async () => {
    const results = await Promise.all([reg(7), reg(7), reg(7)]);
    expect(results.filter((r) => r.kind === "owed")).toHaveLength(1);
    expect(await inviteBonusUsed(redis, cfg)).toBe(1);
  });

  it("writes nothing for junk input", async () => {
    expect((await registerInviteBonus(redis, cfg, { inviteeRoot: "nope", wallet: addr(1), referrer: REF, at: IN })).kind).toBe("invalid");
    expect((await registerInviteBonus(redis, cfg, { inviteeRoot: addr(1), wallet: "0x12", referrer: REF, at: IN })).kind).toBe("invalid");
    expect(fake.writes()).toEqual([]);
  });

  it("an empty pot gives nothing", async () => {
    expect((await registerInviteBonus(redis, { ...cfg, potWei: "0" }, { inviteeRoot: addr(1), wallet: addr(2), referrer: REF, at: IN })).kind).toBe("full");
  });
});

describe("runInviteBonusPayout", () => {
  it("sends exactly 6,000 G$ to each invitee's wallet once, oldest first, and counts it", async () => {
    await reg(1, IN + 10); await reg(2, IN);
    const s = sender(100_000);
    const r = await runInviteBonusPayout(redis, s, LOCK, cfg);
    expect(r.ok).toBe(true);
    expect(s.sent).toEqual([{ to: addr(1_002), wei: 6_000n * G }, { to: addr(1_001), wei: 6_000n * G }]);
    expect(await fake.get(keys.ibPaidG(cfg.id))).toBe(12_000);
    expect(await fake.get<InviteBonusRecord>(keys.ibRecord(cfg.id, addr(1)))).toMatchObject({ status: "paid", tx: "0xtx2" });
    // Again: nothing more is sent.
    await runInviteBonusPayout(redis, s, LOCK, cfg);
    expect(s.sent).toHaveLength(2);
    expect(fake.has(LOCK)).toBe(false);
  });

  it("waits, in order, when the wallet is short, and pays once refilled", async () => {
    await reg(1, IN); await reg(2, IN + 1);
    const r = await runInviteBonusPayout(redis, sender(7_000), LOCK, cfg);
    expect(r).toMatchObject({ ok: true, reason: "wallet-short", waiting: 1 });
    expect(r.paid.map((p) => p.root)).toEqual([addr(1)]);
    expect(await fake.get(keys.ibPaidG(cfg.id))).toBe(6_000);
    const r2 = await runInviteBonusPayout(redis, sender(10_000), LOCK, cfg);
    expect(r2.paid.map((p) => p.root)).toEqual([addr(2)]);
    expect(await fake.get(keys.ibPaidG(cfg.id))).toBe(12_000);
  });

  it("rolls back a failed send exactly, so G$ circulated never counts unsent money", async () => {
    await reg(1);
    const r = await runInviteBonusPayout(redis, sender(100_000, new Set([addr(1_001)])), LOCK, cfg);
    expect(r.errors).toHaveLength(1);
    expect(await fake.get(keys.ibPaidG(cfg.id))).toBe(0);
    expect(await fake.get<InviteBonusRecord>(keys.ibRecord(cfg.id, addr(1)))).toMatchObject({ status: "owed" });
    expect(fake.zmembers(keys.ibOwed(cfg.id))).toEqual([[addr(1), IN]]);
    expect((await runInviteBonusPayout(redis, sender(100_000), LOCK, cfg)).paid).toHaveLength(1);
  });

  it("never sends while another payout holds the reward wallet", async () => {
    await reg(1);
    await fake.set(LOCK, "1", { ex: 300 });
    const s = sender(100_000);
    expect(await runInviteBonusPayout(redis, s, LOCK, cfg)).toMatchObject({ ok: false, reason: "another-run-in-progress" });
    expect(s.sent).toEqual([]);
  });

  it("never re-sends a welcome left mid-send by a killed process", async () => {
    await reg(1);
    const rec = await fake.get<InviteBonusRecord>(keys.ibRecord(cfg.id, addr(1)));
    await fake.set(keys.ibRecord(cfg.id, addr(1)), JSON.stringify({ ...rec, status: "sending" }));
    const s = sender(100_000);
    await runInviteBonusPayout(redis, s, LOCK, cfg);
    expect(s.sent).toEqual([]);
  });

  it("keeps runs apart: a new run id has its own pot, records and total", async () => {
    await reg(1);
    const next = { ...cfg, id: "test-ib-2" };
    expect((await registerInviteBonus(redis, next, { inviteeRoot: addr(1), wallet: addr(1_001), referrer: REF, at: IN })).kind).toBe("owed");
    expect(await inviteBonusUsed(redis, next)).toBe(1);
    expect(await inviteBonusUsed(redis, cfg)).toBe(1);
  });
});

describe("buildInviteBonusBoard", () => {
  const A = addr(0xa), B = addr(0xb), C = addr(0xc);
  it("ranks by people brought in, then whoever got there first", () => {
    const board = buildInviteBonusBoard([
      { referrer: A, invitee: addr(1), at: 10 },
      { referrer: B, invitee: addr(2), at: 5 },
      { referrer: B, invitee: addr(3), at: 20 },
      { referrer: A, invitee: addr(4), at: 15 },
      { referrer: C, invitee: addr(5), at: 1 },
    ], new Map([[addr(1), "paid"], [addr(3), "owed"]]));
    expect(board.map((e) => e.root)).toEqual([A, B, C]); // A and B tie on 2; A reached 2 at 15, B at 20
    expect(board[0]).toMatchObject({ count: 2, welcomed: 1 });
    expect(board[0].invitees.map((i) => [i.root, i.bonus])).toEqual([[addr(1), "paid"], [addr(4), null]]);
    expect(board[1].welcomed).toBe(1);
  });
  it("is empty with no referrals", () => {
    expect(buildInviteBonusBoard([], new Map())).toEqual([]);
  });
});
