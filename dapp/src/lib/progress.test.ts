import { describe, it, expect } from "vitest";
import { pickNextBadge, nextStreakGoal, count } from "./progress";

const b = (id: string, have: number | null, need = 10, earned = false) => ({
  id, name: id, description: "", earned, progress: have === null ? null : { have, need },
});

describe("next badge", () => {
  it("picks the one you're closest to", () => {
    expect(pickNextBadge([b("a", 2, 10), b("b", 40, 50), b("c", 1, 1, true)])?.id).toBe("b");
  });
  it("prefers the smaller goal on a tie", () => {
    expect(pickNextBadge([b("big", 50, 100), b("small", 5, 10)])?.id).toBe("small");
  });
  it("skips earned badges, ones without a count, and finished counts", () => {
    expect(pickNextBadge([b("x", 3, 10, true), b("y", null), b("z", 10, 10)])).toBeNull();
  });
  it("still offers a first badge at zero", () => {
    expect(pickNextBadge([b("first", 0, 1)])?.id).toBe("first");
  });
  it("puts a badge you've started ahead of an untouched one-off", () => {
    expect(pickNextBadge([b("night-owl", 0, 1), b("hunt-machine", 12, 50)])?.id).toBe("hunt-machine");
  });
  it("with nothing started, offers the earliest smallest goal", () => {
    expect(pickNextBadge([b("first-hunt", 0, 1), b("night-owl", 0, 1), b("ladder", 0, 10)])?.id).toBe("first-hunt");
  });
});

describe("streak goals", () => {
  it("steps through 7, 14, 30", () => {
    expect(nextStreakGoal(0)).toBe(7);
    expect(nextStreakGoal(7)).toBe(14);
    expect(nextStreakGoal(20)).toBe(30);
    expect(nextStreakGoal(30)).toBeNull();
  });
});

describe("counts", () => {
  it("reads well at every size", () => {
    expect(count(7)).toBe("7");
    expect(count(1240)).toBe("1,240");
    expect(count(12_400)).toBe("12.4k");
    expect(count(240_000)).toBe("240k");
  });
});
