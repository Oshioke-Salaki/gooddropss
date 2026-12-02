import { describe, it, expect } from "vitest";
import { COMP_DEFAULT, type CompConfig } from "./competition";
import { basePoints, dropPoints, isBigDrop, networkBonus, scoringWeights, type NetworkInput } from "./compScoring";

const G = 10n ** 18n;
const w = scoringWeights(COMP_DEFAULT);

describe("the December rules", () => {
  it("referrals are worth 3, big drops start at 200 G$ and count double, minimum drop stays 100", () => {
    expect(w.refWeight).toBe(3);
    expect(w.bigDropWei).toBe(200n * G);
    expect(w.bigPoints).toBe(2);
    expect(w.minDropWei).toBe(100n * G);
  });
  it("this season's recruits are worth exactly 4x your older team at both levels (as the flyer says)", () => {
    expect(w.l1New).toBeCloseTo(w.l1Old * 4);
    expect(w.l2New).toBeCloseTo(w.l2Old * 4);
    expect(w.l1Old).toBeGreaterThan(0); // but the older team still counts
  });
});

describe("drop points", () => {
  it("a 200 G$ drop is big, 199 G$ is not", () => {
    expect(isBigDrop(200n * G, w)).toBe(true);
    expect(isBigDrop(199n * G, w)).toBe(false);
  });
  it("each person once; a big-drop claimer counts double", () => {
    expect(dropPoints([{ big: true }, { big: false }, { big: false }], w)).toBe(4);
  });
  it("base = drop points + claims + 3 per referral", () => {
    expect(basePoints({ dropPts: 4, claims: 2, refs: 3 }, w)).toBe(15);
  });
});

describe("old seasons score exactly as before", () => {
  // The November config had no big drops and one set of network weights.
  const nov: CompConfig = { ...COMP_DEFAULT, referralBonusWeight: 1.5, downlineWeights: [0.25, 0.1], legacyDownlineWeights: undefined, bigDropWei: undefined, bigDropPoints: undefined };
  const v = scoringWeights(nov);
  it("no big-drop bonus, and the same network weight for everyone", () => {
    expect(dropPoints([{ big: true }, { big: false }], v)).toBe(2);
    expect([v.l1New, v.l2New]).toEqual([0.25, 0.1]);
    expect([v.l1Old, v.l2Old]).toEqual([0.25, 0.1]);
  });
  it("junk settings fall back to safe values, never to bigger ones", () => {
    const junk = scoringWeights({ ...nov, downlineWeights: [5, -1], bigDropWei: "abc", bigDropPoints: 99, referralBonusWeight: Number.NaN });
    expect([junk.l1New, junk.l2New]).toEqual([1, 0]);
    expect(junk.bigDropWei).toBeNull();
    expect(junk.bigPoints).toBe(1);
    expect(junk.refWeight).toBe(1.5);
  });
});

describe("network bonus", () => {
  // ME referred NEW (this season) and OLD (last season). NEW referred KID (this season).
  const ME = "me", NEW = "new", OLD = "old", KID = "kid";
  const input = (over: Partial<NetworkInput> = {}): NetworkInput => ({
    base: new Map([[NEW, 10], [OLD, 10], [KID, 10], [ME, 0]]),
    parentOf: new Map([[NEW, ME], [OLD, ME], [KID, NEW], [ME, null]]),
    grandOf: new Map([[ME, null], [NEW, ME]]),
    joinedInWindow: (n) => n === NEW || n === KID,
    verified: new Set([ME, NEW, OLD, KID]),
    ...over,
  });

  it("a recruit from this season is worth 4x an older one at level 1", () => {
    const r = networkBonus(input(), w);
    // NEW: 0.4 × 10 = 4, OLD: 0.1 × 10 = 1, KID via NEW at level 2: 0.16 × 10 = 1.6
    expect(r.depth.get(ME)).toBeCloseTo(6.6);
    expect(r.fresh.get(ME)).toBeCloseTo(5.6);
    expect(r.depth.get(NEW)).toBeCloseTo(4); // KID at level 1 for NEW
    expect([...r.downline.get(ME)!].sort()).toEqual([KID, NEW, OLD].sort());
  });

  it("unknown join time counts as the older, smaller weight", () => {
    const r = networkBonus(input({ joinedInWindow: () => false }), w);
    expect(r.depth.get(ME)).toBeCloseTo(1 + 1 + 0.4);
  });

  it("the unverified neither earn nor pass on network points, and nothing cycles", () => {
    expect(networkBonus(input({ verified: new Set([NEW, OLD, KID]) }), w).depth.get(ME)).toBeUndefined();
    const cyc = networkBonus({ ...input(), parentOf: new Map([[ME, ME]]), base: new Map([[ME, 10]]) }, w);
    expect(cyc.depth.size).toBe(0);
  });

  it("an inactive person (base 0) passes nothing on", () => {
    expect(networkBonus(input({ base: new Map([[NEW, 0]]) }), w).depth.size).toBe(0);
  });
});
