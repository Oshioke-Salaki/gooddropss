import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanNairaInput, gForNaira, groupNaira, loadPayUnit, savePayUnit } from "@/lib/shopPrice";

afterEach(() => vi.unstubAllGlobals());

describe("paying a shop in naira", () => {
  it("sends enough whole G$ for the shop to get the naira back, never less", () => {
    // ₦0.17 per G$ after withdrawal fees: ₦50,000 needs 294,118 G$ (294,117.6 rounded up).
    expect(gForNaira(50_000, 0.17)).toBe("294118");
    expect(Number(gForNaira(50_000, 0.17)) * 0.17).toBeGreaterThanOrEqual(50_000);
    expect(gForNaira(1_000, 0.2)).toBe("5000"); // exact amounts don't gain a G$
  });
  it("gives nothing when there's no rate or no amount", () => {
    expect(gForNaira(50_000, null)).toBe("");
    expect(gForNaira(50_000, 0)).toBe("");
    expect(gForNaira(0, 0.17)).toBe("");
  });
  it("keeps the typed naira clean", () => {
    expect(cleanNairaInput("₦050,000")).toBe("50000");
    expect(groupNaira("1250000")).toBe("1,250,000");
  });
  it("starts in naira for people in Nigeria and remembers their choice", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    expect(loadPayUnit(true)).toBe("ngn");
    expect(loadPayUnit(false)).toBe("g");
    savePayUnit("g");
    expect(loadPayUnit(true)).toBe("g");
  });
});
