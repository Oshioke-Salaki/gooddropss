import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberValoraFailed, showOtherSignIns, valoraHasFailed } from "./valoraFallback";

afterEach(() => vi.unstubAllGlobals());

describe("showOtherSignIns", () => {
  it("never hides them outside Valora", () => {
    expect(showOtherSignIns({ inValora: false, canConnectValora: true, failed: false })).toBe(true);
  });
  it("hides them in Valora until connecting fails", () => {
    expect(showOtherSignIns({ inValora: true, canConnectValora: true, failed: false })).toBe(false);
    expect(showOtherSignIns({ inValora: true, canConnectValora: true, failed: true })).toBe(true);
  });
  it("never leaves someone with no way in", () => {
    expect(showOtherSignIns({ inValora: true, canConnectValora: false, failed: false })).toBe(true);
  });
});

describe("remembering a failure", () => {
  it("lasts for the visit", () => {
    const m = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v) });
    expect(valoraHasFailed()).toBe(false);
    rememberValoraFailed();
    expect(valoraHasFailed()).toBe(true);
  });
  it("copes with blocked storage", () => {
    vi.stubGlobal("sessionStorage", { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    expect(() => rememberValoraFailed()).not.toThrow();
    expect(valoraHasFailed()).toBe(false);
  });
});
