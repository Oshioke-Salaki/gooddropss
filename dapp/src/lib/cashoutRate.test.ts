import { describe, expect, it } from "vitest";
import { dollarsFromG, formatDollars, gFromDollars, gPriceLine, rateFromQuote, type CashOutRate } from "@/lib/cashoutRate";

// 100,000 G$ → ₦14,000 gross at ₦1,400 per $1, so 1 G$ = ₦0.14 = $0.0001.
const quote = {
  amountG: "100000",
  receive: { naira: 13_860, minimumNaira: 0 },
  fees: [{ type: "network", label: "Bank fee", naira: 140 }],
  nairaPerDollar: 1400,
};

describe("rateFromQuote", () => {
  it("reads the rate before fees", () => {
    const r = rateFromQuote(quote)!;
    expect(r.nairaPerG).toBeCloseTo(0.14, 10);
    expect(r.dollarsPerG).toBeCloseTo(0.0001, 12);
    expect(r.nairaPerDollar).toBe(1400);
  });

  it("takes G$-priced fees off the base", () => {
    const r = rateFromQuote({ ...quote, receive: { naira: 13_860, minimumNaira: 0 }, fees: [{ type: "x", label: "x", amountG: "1000" }, { type: "n", label: "n", naira: 0 }] })!;
    expect(r.nairaPerG).toBeCloseTo(13_860 / 99_000, 10);
  });

  it("returns null when there's no usable rate", () => {
    expect(rateFromQuote({ ...quote, nairaPerDollar: 0 })).toBeNull();
    expect(rateFromQuote({ ...quote, receive: { naira: 0, minimumNaira: 0 }, fees: [] })).toBeNull();
    expect(rateFromQuote({ ...quote, amountG: "0" })).toBeNull();
  });
});

describe("conversions", () => {
  const rate: CashOutRate = { nairaPerG: 0.14, dollarsPerG: 0.0001, nairaPerDollar: 1400 };

  it("turns dollars into whole G$, rounding down", () => {
    expect(gFromDollars("40", rate)).toBe("400000");
    expect(gFromDollars("0.00015", rate)).toBe("1");
    expect(gFromDollars("", rate)).toBe("");
    expect(gFromDollars("5", null)).toBe("");
  });

  it("turns G$ into dollars to the cent, rounding down", () => {
    expect(dollarsFromG("400000", rate)).toBe("40");
    expect(dollarsFromG(123_456, rate)).toBe("12.34");
    expect(dollarsFromG("0", rate)).toBe("");
  });

  it("never asks for more G$ than the dollars typed", () => {
    for (const d of ["0.01", "1.99", "12.34", "19.99"]) {
      expect(Number(gFromDollars(d, rate)) * rate.dollarsPerG).toBeLessThanOrEqual(Number(d) + 1e-12);
    }
  });
});

describe("formatting", () => {
  it("writes dollars plainly", () => {
    expect(formatDollars(40)).toBe("$40");
    expect(formatDollars(1250.5)).toBe("$1,250.50");
    expect(formatDollars(0.004)).toBe("under $0.01");
    expect(formatDollars(0)).toBe("$0");
  });

  it("picks a readable G$ amount for the price line", () => {
    expect(gPriceLine({ nairaPerG: 0.14, dollarsPerG: 0.0001, nairaPerDollar: 1400 })).toBe("1,000 G$ = $0.1");
    expect(gPriceLine({ nairaPerG: 1400, dollarsPerG: 1, nairaPerDollar: 1400 })).toBe("1 G$ = $1");
  });
});
