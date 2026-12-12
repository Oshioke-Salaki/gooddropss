import { describe, expect, it } from "vitest";
import { LINEUP, lineupStatus } from "./seasonLineup";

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
    expect(lineupStatus(item("feedback"), now)).toEqual({ state: "live", text: "until 19 Dec" });
    expect(lineupStatus(item("content"), now)).toEqual({ state: "live", text: "until 30 Dec" });
    expect(lineupStatus(item("referrals"), now)).toEqual({ state: "live", text: "until 3 Jan" });
  });
  it("shows the Christmas break between the two points races", () => {
    const now = at("2026-12-22T12:00:00Z");
    expect(lineupStatus(item("points"), now)).toEqual({ state: "break", text: "Race 2 starts Sat 26 Dec" });
    expect(lineupStatus(item("points"), at("2026-12-26T00:00:00Z"))).toEqual({ state: "live", text: "Race 2 · until 3 Jan" });
  });
  it("ends at 11:59 pm WAT on the last day", () => {
    expect(lineupStatus(item("feedback"), at("2026-12-19T22:59:59Z")).state).toBe("live");
    expect(lineupStatus(item("feedback"), at("2026-12-19T23:00:00Z"))).toEqual({ state: "ended", text: "Ended" });
    expect(lineupStatus(item("points"), at("2027-01-03T22:59:59Z")).state).toBe("live");
    expect(lineupStatus(item("points"), at("2027-01-03T23:00:00Z")).state).toBe("ended");
  });
});
