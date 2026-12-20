import { describe, expect, it } from "vitest";
import { nextStreakWeek, parseStreakReward, rewardToShow, type StreakReward } from "./streakReward";

const r = (week: number, g = 1810): StreakReward => ({ week, label: "x", g, days: 4, paidAt: "", txHash: "" });

describe("parseStreakReward", () => {
  it("reads a stored record, as an object or a string", () => {
    const v = { week: 1, label: "13 to 19 Dec", g: 1810, days: 6, paidAt: "2026-12-21T09:00:00Z", txHash: "0xabc" };
    expect(parseStreakReward(v)).toEqual(v);
    expect(parseStreakReward(JSON.stringify(v))).toEqual(v);
  });
  it("rejects junk, unknown weeks and empty amounts", () => {
    expect(parseStreakReward(null)).toBeNull();
    expect(parseStreakReward("not json")).toBeNull();
    expect(parseStreakReward({ week: 9, g: 100 })).toBeNull();
    expect(parseStreakReward({ week: 1, g: 0 })).toBeNull();
  });
  it("fills a missing label and day count from the week", () => {
    expect(parseStreakReward({ week: 2, g: 1500 })).toMatchObject({ label: "20 to 26 Dec", days: 3 });
  });
});

describe("rewardToShow", () => {
  it("shows the newest unseen week, once", () => {
    expect(rewardToShow([r(1), r(2)], 0)?.week).toBe(2);
    expect(rewardToShow([r(1)], 0)?.week).toBe(1);
    expect(rewardToShow([r(1)], 1)).toBeNull();
    expect(rewardToShow([], 0)).toBeNull();
  });
});

describe("nextStreakWeek", () => {
  it("names the week to keep going in, and none after the last", () => {
    expect(nextStreakWeek(1)?.paid).toBe("Monday 28 December");
    expect(nextStreakWeek(3)).toBeNull();
  });
});
