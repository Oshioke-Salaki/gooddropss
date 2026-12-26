import { describe, expect, it } from "vitest";
import { LINEUP, SEASON_ENDS, lineupStatus, pointsRaceFor } from "./seasonLineup";

const item = (id: string) => LINEUP.find((i) => i.id === id)!;
const at = (iso: string) => Date.parse(iso) / 1000;

describe("lineupStatus", () => {
  it("shows every competition as starting before 10 am on 12 Dec", () => {
    const now = at("2026-12-12T08:00:00Z"); // 9 am WAT
    expect(lineupStatus(item("content"), now)).toEqual({ state: "soon", text: "Starts Sat 12 Dec" });
    expect(lineupStatus(item("streak"), now).state).toBe("soon");
  });
  it("is live once open, with its end date", () => {
    const now = at("2026-12-12T09:00:00Z"); // 10 am WAT
    expect(lineupStatus(item("points"), now)).toEqual({ state: "live", text: "Race 1 · until 20 Dec" });
    expect(lineupStatus(item("feedback"), now)).toEqual({ state: "live", text: "until 21 Dec" });
    expect(lineupStatus(item("content"), now)).toEqual({ state: "live", text: "until 30 Dec" });
    expect(lineupStatus(item("referrals"), now)).toEqual({ state: "live", text: "Race 1 · until 23 Dec" });
    expect(lineupStatus(item("referrals"), at("2026-12-26T12:00:00Z"))).toEqual({ state: "live", text: "Race 2 · until 3 Jan" });
  });
  it("shows the short break between the two points races", () => {
    const now = at("2026-12-21T12:00:00Z");
    expect(lineupStatus(item("points"), now)).toEqual({ state: "break", text: "Race 2 starts Wed 23 Dec" });
    expect(lineupStatus(item("points"), at("2026-12-23T07:59:59Z")).state).toBe("break");
    expect(lineupStatus(item("points"), at("2026-12-23T08:00:00Z"))).toEqual({ state: "live", text: "Race 2 · until 3 Jan" });
  });
  it("ends at 11:59 pm WAT on the last day", () => {
    expect(lineupStatus(item("feedback"), at("2026-12-21T17:00:00Z")).state).toBe("live");
    expect(lineupStatus(item("feedback"), at("2026-12-21T17:00:01Z"))).toEqual({ state: "ended", text: "Ended" });
    expect(lineupStatus(item("points"), at("2027-01-03T22:59:59Z")).state).toBe("live");
    expect(lineupStatus(item("points"), at("2027-01-03T23:00:00Z")).state).toBe("ended");
  });
});

describe("the welcome chest", () => {
  it("is always on, and doesn't move the season's end", () => {
    expect(lineupStatus(item("welcome"), at("2026-12-01T00:00:00Z"))).toEqual({ state: "live", text: "Always on" });
    expect(lineupStatus(item("welcome"), at("2027-03-01T00:00:00Z")).state).toBe("live");
    expect(SEASON_ENDS).toBe(at("2027-01-03T23:00:00Z") - 1);
    expect(LINEUP).toHaveLength(6);
  });
});

describe("pointsRaceFor", () => {
  it("knows race 1, its payday and that race 2 follows", () => {
    const r = pointsRaceFor(at("2026-12-12T09:00:00Z"))!;
    expect(r.label).toBe("Race 1");
    expect(r.dates).toBe("12 Dec to 20 Dec");
    expect(r.paid).toBe("Monday 21 December");
    expect(r.next).toMatchObject({ label: "Race 2", short: "Wed 23 Dec" });
  });
  it("matches a start the admin nudged by a few hours", () => {
    expect(pointsRaceFor(at("2026-12-23T05:00:00Z"))?.label).toBe("Race 2");
  });
  it("race 2 is the last one", () => {
    expect(pointsRaceFor(at("2026-12-23T08:00:00Z"))?.next).toBeNull();
  });
  it("returns null for dates outside the lineup", () => {
    expect(pointsRaceFor(at("2026-12-02T16:00:00Z"))).toBeNull();
  });
});
