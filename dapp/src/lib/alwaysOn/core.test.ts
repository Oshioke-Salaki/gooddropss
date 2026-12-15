import { describe, it, expect } from "vitest";
import { validateSettings, settingsDigest, resolveArea, estimate, DEFAULTS, LIMITS, type AonSettings } from "./config";
import { apply, check, committed, fromJson, held, live, summary, toJson, toWei, ZERO, type Totals } from "./ledger";
import { planRun, lagosClock, BATCH_MAX, type PlanInput } from "./schedule";
import { pickSpots, rng, MIN_GAP_M, type Candidate } from "./placement";
import { haversineM, cellOf } from "@/lib/coverage";

// ── config ───────────────────────────────────────────────────────────────────

const good: AonSettings = {
  ...DEFAULTS,
  name: "Kunu Plug Fridays",
  areas: [{ kind: "city", cityId: "lafia" }, { kind: "circle", lat: 8.475, lng: 8.554, radiusM: 1500, label: "Fulafia campus" }],
};

describe("validateSettings", () => {
  it("accepts good settings and tidies them", () => {
    const r = validateSettings({ ...good, name: "  Kunu   Plug  Fridays ", days: [5, 1, 1, 9] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings.name).toBe("Kunu Plug Fridays");
    expect(r.settings.days).toEqual([1, 5]);
    expect(r.settings.areas).toHaveLength(2);
  });

  it("drops repeated areas", () => {
    const r = validateSettings({ ...good, areas: [{ kind: "city", cityId: "lafia" }, { kind: "city", cityId: "lafia" }] });
    expect(r.ok && r.settings.areas).toHaveLength(1);
  });

  const bad: [string, Partial<Record<keyof AonSettings, unknown>>, RegExp][] = [
    ["short name", { name: "a" }, /Name/],
    ["no areas", { areas: [] }, /at least one area/],
    ["unknown city", { areas: [{ kind: "city", cityId: "atlantis" }] }, /cities/],
    ["circle at 0,0", { areas: [{ kind: "circle", lat: 0, lng: 0, radiusM: 1000, label: "Here" }] }, /location/],
    ["huge circle", { areas: [{ kind: "circle", lat: 8.4, lng: 8.5, radiusM: 9000, label: "Big" }] }, /radius/],
    ["unnamed circle", { areas: [{ kind: "circle", lat: 8.4, lng: 8.5, radiusM: 1000, label: "" }] }, /name/],
    ["no days", { days: [] }, /at least one day/],
    ["backwards hours", { startHour: 18, endHour: 9 }, /start before/],
    ["window too short", { startHour: 9, endHour: 10 }, /at least 2 hours/],
    ["fractional size", { minDropG: 10.5 }, /whole/],
    ["min above max", { minDropG: 200, maxDropG: 100 }, /smallest drop can't/],
    ["above the contract", { maxDropG: 501 }, /largest drop can be 500/],
    ["cap below a drop", { dailyCapG: 5, minDropG: 20 }, /daily limit/],
    ["budget below a day", { totalBudgetG: 100, dailyCapG: 2000 }, /at least one day/],
    ["too many live", { maxLive: 500 }, /at once/],
    ["drop too short", { dropHours: 1 }, /stay/],
    ["http logo", { logo: "http://x.com/a.png" }, /https/],
  ];
  for (const [label, patch, err] of bad) {
    it(`refuses ${label}`, () => {
      const r = validateSettings({ ...good, ...patch });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(err);
    });
  }

  it("uses the chain's drop limits when given", () => {
    expect(validateSettings({ ...good, maxDropG: 800 }, { minG: 1, maxG: 1000 }).ok).toBe(true);
    const r = validateSettings({ ...good, minDropG: 2 }, { minG: 5, maxG: 500 });
    expect(r.ok).toBe(false);
  });

  it("fingerprints settings stably and notices changes", () => {
    expect(settingsDigest(good)).toBe(settingsDigest({ ...good }));
    expect(settingsDigest(good)).not.toBe(settingsDigest({ ...good, dailyCapG: good.dailyCapG + 1 }));
    expect(settingsDigest(null)).toBe("none");
  });

  it("resolves cities and circles to circles", () => {
    expect(resolveArea({ kind: "city", cityId: "lafia" })).toMatchObject({ label: "Lafia", radiusM: 30_000 });
    expect(resolveArea({ kind: "city", cityId: "nowhere" })).toBeNull();
  });

  it("estimates drops a day and days of budget", () => {
    expect(estimate({ ...good, minDropG: 20, maxDropG: 100, dailyCapG: 2000, totalBudgetG: 30_000 }))
      .toEqual({ dropsPerDay: 33, daysOfBudget: 15, activeDaysPerWeek: 7 });
    expect(LIMITS.contractMaxG).toBe(500);
  });
});

// ── ledger ───────────────────────────────────────────────────────────────────

describe("ledger", () => {
  const g = toWei;
  it("tracks a full cycle: pull, drop, claim, take back, reuse, refund", () => {
    let t: Totals = ZERO;
    t = apply(t, "pulled", g(1000));
    t = apply(t, "created", g(1000));          // 10 drops x 100
    expect(held(t)).toBe(0n);
    expect(live(t)).toBe(g(1000));
    t = apply(t, "claimed", g(300));           // 3 found
    t = apply(t, "reclaimed", g(700));         // 7 expired, back to us
    expect(held(t)).toBe(g(700));
    expect(live(t)).toBe(0n);
    expect(committed(t)).toBe(g(300));         // only what was found counts
    t = apply(t, "created", g(500));           // reused, no new pull
    t = apply(t, "refunded", g(200));          // sponsor withdraws the rest
    expect(held(t)).toBe(0n);
    expect(summary(t, 5000)).toEqual({ spentG: 300, liveG: 500, heldG: 0, refundedG: 200, leftG: 4200 });
  });

  it("refuses movements that can't happen", () => {
    expect(() => apply(ZERO, "created", g(1))).toThrow(/more left/);
    expect(() => apply(apply(ZERO, "pulled", g(5)), "refunded", g(6))).toThrow(/more left/);
    const dropped = apply(apply(ZERO, "pulled", g(5)), "created", g(5));
    expect(() => apply(dropped, "claimed", g(6))).toThrow(/more came back/);
    expect(() => apply(ZERO, "pulled", 0n)).toThrow(/positive/);
  });

  it("round-trips through JSON exactly, and rejects corrupt totals", () => {
    const t = apply(apply(ZERO, "pulled", 123456789012345678901n), "created", 1n);
    expect(fromJson(toJson(t))).toEqual(t);
    expect(fromJson(null)).toEqual(ZERO);
    expect(() => fromJson({ created: "5" })).toThrow();
    expect(() => check({ ...ZERO, pulled: -1n })).toThrow(/negative/);
  });
});

// ── schedule ─────────────────────────────────────────────────────────────────

// Monday 14 Dec 2026, 12:00 in Lagos (11:00 UTC).
const MON_NOON = Date.UTC(2026, 11, 14, 11, 0) / 1000;

function input(p: Partial<Omit<PlanInput, "cfg">> & { cfg?: Partial<PlanInput["cfg"]> } = {}): PlanInput {
  return {
    nowS: MON_NOON, runEveryMin: 15, placedTodayG: 0, liveCount: 0, committedG: 0,
    heldG: 0, allowanceG: 1_000_000, sponsorBalanceG: 1_000_000, rand: 0.5,
    ...p,
    cfg: {
      status: "active", days: [0, 1, 2, 3, 4, 5, 6], startHour: 8, endHour: 20,
      minDropG: 20, maxDropG: 100, dailyCapG: 2400, maxLive: 50, totalBudgetG: 100_000, ...p.cfg,
    },
  };
}

describe("planRun", () => {
  it("knows Lagos time", () => {
    expect(lagosClock(MON_NOON)).toMatchObject({ weekday: 1, secOfDay: 12 * 3600, dayKey: "2026-12-14" });
    // 23:30 UTC Sunday is already Monday in Lagos.
    expect(lagosClock(Date.UTC(2026, 11, 13, 23, 30) / 1000)).toMatchObject({ weekday: 1, dayKey: "2026-12-14" });
  });

  it("paces the day evenly, one run ahead", () => {
    // Noon is 4h into a 12h window; +15 min: 4.25/12 of 2400 = 850 due.
    const p = planRun(input({ rand: 0 }));
    expect(p).toEqual({ kind: "seed", count: 20, sizeG: 20, pullG: 400 });
    const q = planRun(input({ rand: 0.999 }));       // size 100: 8 drops = 800 of 850 due
    expect(q).toEqual({ kind: "seed", count: 8, sizeG: 100, pullG: 800 });
  });

  it("does nothing when today's share is out", () => {
    expect(planRun(input({ placedTodayG: 850 }))).toEqual({ kind: "skip", reason: "on-pace" });
    expect(planRun(input({ placedTodayG: 840 }))).toEqual({ kind: "skip", reason: "on-pace" }); // 10 due < 20 min drop
  });

  it("makes the last drop of the day fit what's due", () => {
    // Last slot (19:55): 40 G$ due, size would be 74: placed as one 40 G$ drop.
    const p = planRun(input({ nowS: MON_NOON + 7 * 3600 + 55 * 60, placedTodayG: 2360, rand: 0.68 }));
    expect(p).toEqual({ kind: "seed", count: 1, sizeG: 40, pullG: 40 });
  });

  it("waits for a fuller batch when only the pace holds it back", () => {
    // Noon: 40 G$ due would be a one-drop transaction. Wait.
    expect(planRun(input({ placedTodayG: 810, rand: 0.68 }))).toEqual({ kind: "skip", reason: "on-pace" });
    // But a nearly full map or a nearly spent budget never waits.
    const p = planRun(input({ placedTodayG: 810, rand: 0, liveCount: 49 }));
    expect(p).toEqual({ kind: "seed", count: 1, sizeG: 20, pullG: 20 });
    // A small daily limit uses a smaller floor, so the day still gets several batches.
    const small = planRun(input({ cfg: { dailyCapG: 160, minDropG: 20, maxDropG: 20 }, rand: 0 }));
    expect(small).toEqual({ kind: "seed", count: 2, sizeG: 20, pullG: 40 });
  });

  it("respects days, hours and status", () => {
    expect(planRun(input({ cfg: { days: [2, 3] } }))).toEqual({ kind: "skip", reason: "off-day" });
    expect(planRun(input({ cfg: { startHour: 13, endHour: 20 } }))).toEqual({ kind: "skip", reason: "outside-hours" });
    expect(planRun(input({ cfg: { startHour: 8, endHour: 12 } }))).toEqual({ kind: "skip", reason: "outside-hours" }); // end is exclusive
    for (const status of ["pending", "paused", "ended", "rejected"] as const) {
      expect(planRun(input({ cfg: { status } }))).toEqual({ kind: "skip", reason: "not-active" });
    }
  });

  it("never has more live than allowed, and never more than a batch", () => {
    expect(planRun(input({ liveCount: 50 }))).toEqual({ kind: "skip", reason: "map-full" });
    const p = planRun(input({ liveCount: 47, rand: 0 }));
    expect(p.kind === "seed" && p.count).toBe(3);
    const big = planRun(input({ cfg: { dailyCapG: 1_000_000, maxLive: 100 }, rand: 0 }));
    expect(big.kind === "seed" && big.count).toBe(BATCH_MAX);
  });

  it("stops at the budget, counting live drops as committed", () => {
    expect(planRun(input({ committedG: 99_990 }))).toEqual({ kind: "skip", reason: "budget-used" });
    const p = planRun(input({ committedG: 99_900, rand: 0.999 }));  // 100 left: one 100 drop
    expect(p).toEqual({ kind: "seed", count: 1, sizeG: 100, pullG: 100 });
  });

  it("uses what it holds before pulling more, and stops without funds", () => {
    const p = planRun(input({ heldG: 300, rand: 0 }));
    expect(p).toEqual({ kind: "seed", count: 20, sizeG: 20, pullG: 100 });
    const q = planRun(input({ heldG: 1000, rand: 0 }));
    expect(q).toEqual({ kind: "seed", count: 20, sizeG: 20, pullG: 0 });
    expect(planRun(input({ allowanceG: 10, sponsorBalanceG: 5000 }))).toEqual({ kind: "skip", reason: "no-funds" });
    expect(planRun(input({ allowanceG: 5000, sponsorBalanceG: 0 }))).toEqual({ kind: "skip", reason: "no-funds" });
    // Short of a full batch: as many as the funds cover.
    const r = planRun(input({ allowanceG: 70, sponsorBalanceG: 5000, rand: 0 }));
    expect(r).toEqual({ kind: "seed", count: 3, sizeG: 20, pullG: 60 });
  });

  it("never pulls more than it places", () => {
    for (let i = 0; i < 200; i++) {
      const p = planRun(input({ rand: i / 200, heldG: (i * 37) % 400, placedTodayG: (i * 13) % 800, liveCount: i % 50 }));
      if (p.kind !== "seed") continue;
      expect(p.sizeG).toBeGreaterThanOrEqual(20);
      expect(p.sizeG).toBeLessThanOrEqual(100);
      expect(p.pullG).toBeLessThanOrEqual(p.count * p.sizeG);
      expect(p.count).toBeLessThanOrEqual(BATCH_MAX);
    }
  });
});

// ── placement ────────────────────────────────────────────────────────────────

const LAFIA = { lat: 8.49, lng: 8.52, radiusM: 30_000, label: "Lafia" };
const M = 1 / 111_320;
const place = (name: string, northM: number, eastM = 0): Candidate => ({ kind: "place", name, lat: 8.475 + northM * M, lng: 8.554 + eastM * M });
const found = (northM: number, eastM = 0): Candidate => ({ kind: "found", lat: 8.475 + northM * M, lng: 8.554 + eastM * M });

describe("pickSpots", () => {
  const base = { areas: [LAFIA], live: [], cellStatus: new Map(), rand: rng(7) };

  it("only uses real spots inside the areas, with clues", () => {
    const far: Candidate = { kind: "place", name: "Abuja Gate", lat: 9.06, lng: 7.49 };
    const got = pickSpots({ ...base, candidates: [place("Fulafia Gate", 0), far, found(1000)], count: 5 });
    expect(got).toHaveLength(2);
    expect(got.map((g) => g.clue).sort()).toEqual(["Near Fulafia Gate", "Somewhere in Lafia"]);
  });

  it("names a found-before spot after a place close to it", () => {
    const got = pickSpots({ ...base, candidates: [place("Kunu Plug", 0), found(300)], count: 2 });
    expect(got.map((g) => g.clue)).toEqual(["Near Kunu Plug", "Near Kunu Plug"]);
  });

  it("keeps away from live drops and from each other", () => {
    const candidates = [place("A", 0), place("B", 50), place("C", 400), found(450), found(2000)];
    const got = pickSpots({ ...base, candidates, live: [{ lat: 8.475 + 2000 * M, lng: 8.554 }], count: 10 });
    // A and B are 50 m apart (one survives); C and the 450 m spot likewise; 2000 m is next to a live drop.
    expect(got).toHaveLength(2);
    for (let i = 0; i < got.length; i++) for (let j = i + 1; j < got.length; j++) {
      expect(haversineM(got[i], got[j])).toBeGreaterThan(MIN_GAP_M - 2 * 35);
    }
  });

  it("nudges each spot a few metres", () => {
    const [g] = pickSpots({ ...base, candidates: [place("A", 0)], count: 1 });
    const m = haversineM(g, place("A", 0));
    expect(m).toBeGreaterThanOrEqual(9);
    expect(m).toBeLessThanOrEqual(36);
  });

  it("favours areas that need drops", () => {
    const needs = place("Needs", 0);
    const over = place("Over", 0, 5000);
    const cellStatus = new Map([[cellOf(needs.lat, needs.lng), "needs" as const], [cellOf(over.lat, over.lng), "oversupplied" as const]]);
    let needsFirst = 0;
    for (let s = 1; s <= 300; s++) {
      const [g] = pickSpots({ ...base, cellStatus, candidates: [needs, over], count: 1, rand: rng(s) });
      if (haversineM(g, needs) < 50) needsFirst++;
    }
    expect(needsFirst).toBeGreaterThan(250); // weight 4 x 1.2 vs 0.25 x 1.2: about 94%
  });

  it("is repeatable for the same seed", () => {
    const candidates = Array.from({ length: 30 }, (_, i) => found(i * 200));
    const a = pickSpots({ ...base, candidates, count: 8, rand: rng(42) });
    const b = pickSpots({ ...base, candidates, count: 8, rand: rng(42) });
    expect(a).toEqual(b);
    expect(a).toHaveLength(8);
  });

  it("returns nothing without areas or spots", () => {
    expect(pickSpots({ ...base, areas: [], candidates: [place("A", 0)], count: 3 })).toEqual([]);
    expect(pickSpots({ ...base, candidates: [], count: 3 })).toEqual([]);
    expect(pickSpots({ ...base, candidates: [{ kind: "found", lat: 0, lng: 0 }], count: 3 })).toEqual([]);
  });
});
