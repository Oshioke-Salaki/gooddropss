import { describe, expect, it } from "vitest";
import {
  STREAK_WEEKS, STREAK_CAP_G, STREAK_WEEK_POT_G, countStreakWeek, streakProgress, streakShare, streakWeekAt, watDay, type StreakClaim,
} from "./huntStreak";

const G = 10n ** 18n;
const w1 = STREAK_WEEKS[0];
const HOUR = 3600, DAY = 86400;
/** A find `d` days into week 1 at `h` o'clock Nigeria time. */
const at = (d: number, h = 12) => w1.startsAt + d * DAY + h * HOUR;
const find = (claimer: string, dropper: string, t: number, g = 100n): StreakClaim => ({ claimer, dropper, amountWei: g * G, at: t });

describe("hunt streak", () => {
  it("weeks run Sunday to Saturday in Nigeria time and follow on from each other", () => {
    expect(new Date(w1.startsAt * 1000).toISOString()).toBe("2026-12-12T23:00:00.000Z"); // Sun 13 Dec 00:00 WAT
    expect(STREAK_WEEKS[1].startsAt).toBe(w1.endsAt);
    expect(STREAK_WEEKS[2].startsAt).toBe(STREAK_WEEKS[1].endsAt);
    expect(new Date(STREAK_WEEKS[2].endsAt * 1000).toISOString()).toBe("2027-01-02T23:00:00.000Z"); // Sun 3 Jan 00:00 WAT
    expect(streakWeekAt(w1.startsAt - 10).n).toBe(1);
    expect(streakWeekAt(STREAK_WEEKS[1].startsAt).n).toBe(2);
    expect(streakWeekAt(STREAK_WEEKS[2].endsAt + DAY).n).toBe(3);
  });

  it("days are Nigeria calendar days: 11:30 pm and 00:30 am are two days", () => {
    expect(watDay(at(0, 23.5))).toBe("2026-12-13");
    expect(watDay(at(1, 0.5))).toBe("2026-12-14");
  });

  it("qualifies on 3 different days, not 3 finds in one day", () => {
    const r = countStreakWeek([
      find("a", "x", at(0)), find("a", "y", at(2)), find("a", "x", at(6, 23)),
      find("b", "x", at(1, 9)), find("b", "y", at(1, 10)), find("b", "z", at(1, 20)),
    ], w1);
    expect(r.qualified.map((p) => p.root)).toEqual(["a"]);
    expect(r.players.find((p) => p.root === "b")).toMatchObject({ days: ["2026-12-14"], finds: 3, qualified: false });
    expect(r.players.find((p) => p.root === "a")).toMatchObject({ hiders: 2, finds: 3 });
  });

  it("ignores small drops, your own drops and finds outside the week", () => {
    const r = countStreakWeek([
      find("a", "x", at(0), 99n), find("a", "a", at(1)), find("a", "x", w1.startsAt - 1),
      find("a", "x", w1.endsAt), find("a", "x", at(2)), find("a", "x", at(3)),
    ], w1);
    expect(r.players[0]).toMatchObject({ root: "a", days: ["2026-12-15", "2026-12-16"], qualified: false });
  });

  it("paused players are counted but never qualify", () => {
    const three = (who: string) => [find(who, "x", at(0)), find(who, "x", at(1)), find(who, "x", at(2))];
    const r = countStreakWeek([...three("a"), ...three("cheat")], w1, new Set(["cheat"]));
    expect(r.qualified.map((p) => p.root)).toEqual(["a"]);
    expect(r.shareG).toBe(STREAK_CAP_G);
  });

  it("shares the pot equally, capped, in whole G$, never more than the pot", () => {
    expect(streakShare(0)).toBe(0);
    expect(streakShare(1)).toBe(STREAK_CAP_G);
    expect(streakShare(33)).toBe(STREAK_CAP_G); // 33 × 2,000 = 66,000 ≤ 67,000
    expect(streakShare(34)).toBe(Math.floor(STREAK_WEEK_POT_G / 34)); // 1,970
    expect(streakShare(100)).toBe(670);
    for (const n of [1, 7, 34, 99, 1000]) expect(streakShare(n) * n).toBeLessThanOrEqual(STREAK_WEEK_POT_G);
  });
});

describe("streak progress", () => {
  const day = (d: number) => watDay(at(d));
  it("before the week: upcoming, seven days Sunday first", () => {
    const p = streakProgress(w1, [], w1.startsAt - 60);
    expect(p.state).toBe("upcoming");
    expect(p.cells.map((c) => `${c.weekday} ${c.dayOfMonth}`)).toEqual(["Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19"]);
  });
  it("counts today as open until you find a drop today", () => {
    const p = streakProgress(w1, [day(0)], at(1, 9));
    expect(p).toMatchObject({ state: "on_track", need: 2, daysLeft: 6, foundToday: false });
    expect(p.cells[0]).toMatchObject({ found: true, past: true });
    expect(p.cells[1]).toMatchObject({ today: true, found: false });
    expect(streakProgress(w1, [day(0), day(1)], at(1, 20))).toMatchObject({ need: 1, daysLeft: 5, foundToday: true });
  });
  it("says when there aren't enough days left", () => {
    // Friday with no finds: only Friday and Saturday are left, 3 days are needed.
    expect(streakProgress(w1, [], at(5, 10))).toMatchObject({ state: "out_of_days", need: 3, daysLeft: 2 });
    // Thursday with one find: Thu, Fri, Sat left, 2 needed.
    expect(streakProgress(w1, [day(0)], at(4, 10))).toMatchObject({ state: "on_track", need: 2, daysLeft: 3 });
  });
  it("qualified mid-week, then the result after the week", () => {
    const three = [day(0), day(2), day(3)];
    expect(streakProgress(w1, three, at(3, 22)).state).toBe("qualified");
    expect(streakProgress(w1, three, w1.endsAt + 5).state).toBe("ended_qualified");
    expect(streakProgress(w1, three.slice(0, 2), w1.endsAt + 5)).toMatchObject({ state: "ended_short", daysLeft: 0 });
  });
});
