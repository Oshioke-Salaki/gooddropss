import { describe, expect, it } from "vitest";
import { ordinal, parseCompPrize, prizeToShow, type CompPrize } from "./compPrize";

const rec = (o: Partial<CompPrize> = {}): CompPrize => ({
  race: "points-2026-12-12", label: "Points race 1", rank: 3, g: 40000, paidAt: 1797810000, txHash: "0xabc", ...o,
});

describe("parseCompPrize", () => {
  it("reads a stored record, as JSON text or an object", () => {
    expect(parseCompPrize(JSON.stringify(rec()))).toEqual(rec());
    expect(parseCompPrize(rec({ g: 40000.9 }))?.g).toBe(40000);
  });
  it("refuses missing or broken records", () => {
    expect(parseCompPrize(null)).toBeNull();
    expect(parseCompPrize("not json")).toBeNull();
    expect(parseCompPrize({ ...rec(), rank: 0 })).toBeNull();
    expect(parseCompPrize({ ...rec(), g: 0 })).toBeNull();
    expect(parseCompPrize({ ...rec(), race: "" })).toBeNull();
  });
  it("fills a missing label", () => {
    expect(parseCompPrize({ ...rec(), label: undefined })?.label).toBe("Points race");
  });
});

describe("prizeToShow", () => {
  it("shows the newest prize this phone hasn't shown", () => {
    const a = rec(), b = rec({ race: "points-2026-12-21", label: "Points race 2", paidAt: 1798930000 });
    expect(prizeToShow([a, b], [])).toEqual(b);
    expect(prizeToShow([a, b], ["points-2026-12-21"])).toEqual(a);
    expect(prizeToShow([a, b], ["points-2026-12-12", "points-2026-12-21"])).toBeNull();
    expect(prizeToShow([], [])).toBeNull();
  });
});

describe("ordinal", () => {
  it("writes places the way people say them", () => {
    expect([1, 2, 3, 4, 10, 11, 12, 13, 21, 22, 23].map(ordinal))
      .toEqual(["1st", "2nd", "3rd", "4th", "10th", "11th", "12th", "13th", "21st", "22nd", "23rd"]);
  });
});
