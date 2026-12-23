import { describe, it, expect } from "vitest";
import { COMP_DEFAULT, type CompConfig } from "./competition";
import { basePoints, circleWeigher, dropPoints, isBigDrop, networkBonus, scoringWeights, shopDays, showCircleTip, type NetworkInput, type ShopPayment } from "./compScoring";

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

  it("a paused player earns nothing, but an honest person they invited still counts for the one above", () => {
    // NEW is paused: NEW's own activity is gone (no base), NEW earns no network
    // points, and KID's activity still reaches ME at the usual level-2 weight.
    const base = new Map([[OLD, 10], [KID, 10], [ME, 0]]);
    const verified = new Set([ME, OLD, KID]);
    const r = networkBonus(input({ base, verified, paused: new Set([NEW]) }), w);
    expect(r.depth.get(NEW)).toBeUndefined();
    expect(r.depth.get(ME)).toBeCloseTo(1 + 1.6); // OLD at level 1, KID at level 2
    expect([...r.downline.get(ME)!].sort()).toEqual([KID, OLD].sort());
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

describe("closed-circle rule", () => {
  // Undirected contact map from a list of pairs.
  const graph = (pairs: [string, string][]) => {
    const m = new Map<string, Set<string>>();
    const add = (a: string, b: string) => { let s = m.get(a); if (!s) { s = new Set(); m.set(a, s); } s.add(b); };
    for (const [a, b] of pairs) { add(a, b); add(b, a); }
    return m;
  };
  const clique = (names: string[]) => names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b] as [string, string]));
  const ring = Array.from({ length: 10 }, (_, i) => `g${i}`);

  it("is off unless the season sets it", () => {
    expect(scoringWeights(COMP_DEFAULT).circleFull).toBeNull();
    const weigh = circleWeigher(graph(clique(ring)), null);
    expect(weigh("g0", "g1")).toBe(1);
  });
  it("only accepts a share from 0 up to (not including) 1", () => {
    for (const bad of [-0.1, 1, 2, NaN]) expect(scoringWeights({ ...COMP_DEFAULT, circleOverlap: bad }).circleFull).toBeNull();
    expect(scoringWeights({ ...COMP_DEFAULT, circleOverlap: 0.6 }).circleFull).toBe(0.6);
  });
  it("a group that only plays with itself earns nothing from itself", () => {
    const weigh = circleWeigher(graph(clique(ring)), 0.6);
    expect(weigh("g0", "g1")).toBe(0);
    expect(weigh("g1", "g0")).toBe(0); // symmetric
  });
  it("players whose circles barely overlap keep full points", () => {
    // a and b met once; each has their own five other contacts, one shared.
    const pairs: [string, string][] = [["a", "b"], ["a", "s"], ["b", "s"]];
    for (let i = 0; i < 4; i++) { pairs.push(["a", `a${i}`]); pairs.push(["b", `b${i}`]); }
    expect(circleWeigher(graph(pairs), 0.6)("a", "b")).toBe(1);
  });
  it("small friend groups are never touched", () => {
    const five = ["f0", "f1", "f2", "f3", "f4"];
    expect(circleWeigher(graph(clique(five)), 0.6)("f0", "f1")).toBe(1);
  });
  it("shrinks smoothly between the threshold and a fully shared circle", () => {
    // a and b share 4 of a combined circle of 5 (overlap 0.8): (1 − 0.8) / (1 − 0.6) = 0.5
    const pairs: [string, string][] = [["a", "b"], ["a", "x"]];
    for (const s of ["s0", "s1", "s2", "s3"]) { pairs.push(["a", s]); pairs.push(["b", s]); }
    expect(circleWeigher(graph(pairs), 0.6)("a", "b")).toBeCloseTo(0.5);
  });
  it("known limit: a group that plays as much with outsiders as with itself counts in full", () => {
    // The rule makes farming cost as much real play as honest play; it can't
    // tell a big honest community from a group doing that much outside play.
    const pairs = clique(ring);
    ring.forEach((g, i) => { for (let k = 0; k < 10; k++) pairs.push([g, `out${i}_${k}`]); });
    expect(circleWeigher(graph(pairs), 0.6)("g0", "g1")).toBe(1);
  });
  it("drop points scale by each claimer's weight", () => {
    expect(dropPoints([{ big: true, weight: 0.5 }, { big: false, weight: 0 }, { big: false }], w)).toBe(2);
  });
});

describe("the 'meet new people' tip", () => {
  it("shows only when the rule takes a real share of someone's points", () => {
    expect(showCircleTip(6, 8)).toBe(true);
    expect(showCircleTip(0, 8)).toBe(false);
    expect(showCircleTip(0.5, 1)).toBe(false); // a big share, but under a point
    expect(showCircleTip(3, 300)).toBe(false); // 3 points of 300 is noise
  });
});

describe("shop points", () => {
  const on = scoringWeights({ ...COMP_DEFAULT, shopDayPoints: 1 });
  const pay = (payerRoot: string, day: string, g = 50n, ownerRoot = "shop"): ShopPayment => ({ payerRoot, ownerRoot, amountWei: g * G, day });

  it("off unless the race sets points: old races score exactly as before", () => {
    expect(w.shopPoints).toBe(0);
    expect(shopDays([pay("a", "2026-12-23")], w).size).toBe(0);
    expect(basePoints({ dropPts: 4, claims: 2, refs: 3, shopDays: 5 }, w)).toBe(15);
  });
  it("one per day however many shops or payments, from 50 G$", () => {
    const d = shopDays([
      pay("a", "2026-12-23"), pay("a", "2026-12-23", 900n, "other"), pay("a", "2026-12-24"),
      pay("b", "2026-12-23", 49n),
    ], on);
    expect(d.get("a")).toBe(2);
    expect(d.has("b")).toBe(false);
  });
  it("at most 5 days a race", () => {
    const many = Array.from({ length: 9 }, (_, i) => pay("a", `2026-12-${23 + i}`));
    expect(shopDays(many, on).get("a")).toBe(5);
    expect(basePoints({ dropPts: 0, claims: 0, refs: 0, shopDays: 5 }, on)).toBe(5);
  });
  it("paying your own shop never counts", () => {
    expect(shopDays([pay("owner", "2026-12-23", 500n, "owner")], on).size).toBe(0);
  });
  it("junk settings fall back to the safe defaults", () => {
    const j = scoringWeights({ ...COMP_DEFAULT, shopDayPoints: -2, shopMinWei: "abc", shopMaxDays: Number.NaN });
    expect(j.shopPoints).toBe(0);
    expect(j.shopMinWei).toBe(50n * G);
    expect(j.shopMaxDays).toBe(5);
  });
});
