import { describe, it, expect } from "vitest";
import { evaluateSpoofSignals, IP_HARD_KM, IP_SOFT_KM, travelIsPlausible } from "@/lib/antispoof";

const clean = { ipDistanceKm: 20, proxyOrHosting: false, accuracyM: 15, fixAgeMs: 3_000 };

describe("evaluateSpoofSignals", () => {
  it("passes a clean nearby claim", () => {
    const v = evaluateSpoofSignals(clean);
    expect(v.block).toBe(false);
    expect(v.suspicious).toBe(false);
  });

  it("blocks VPN / datacenter IPs with a user-facing message", () => {
    const v = evaluateSpoofSignals({ ...clean, proxyOrHosting: true });
    expect(v.block).toBe(true);
    expect(v.userMessage).toMatch(/VPN/i);
  });

  it("blocks an IP a continent away from the GPS position", () => {
    const v = evaluateSpoofSignals({ ...clean, ipDistanceKm: IP_HARD_KM + 500 });
    expect(v.block).toBe(true);
  });

  it("only logs (never blocks) a moderately distant IP — mobile carriers wander", () => {
    const v = evaluateSpoofSignals({ ...clean, ipDistanceKm: IP_SOFT_KM + 100 });
    expect(v.block).toBe(false);
    expect(v.suspicious).toBe(true);
  });

  it("treats unknown IP distance as not suspicious (geo outage must not punish)", () => {
    const v = evaluateSpoofSignals({ ...clean, ipDistanceKm: null });
    expect(v.block).toBe(false);
    expect(v.suspicious).toBe(false);
  });

  it("soft signals (bad accuracy, stale fix) log but never block", () => {
    const v = evaluateSpoofSignals({ ...clean, accuracyM: 900, fixAgeMs: 600_000 });
    expect(v.block).toBe(false);
    expect(v.suspicious).toBe(true);
    expect(v.reasons.join()).toMatch(/low_accuracy/);
    expect(v.reasons.join()).toMatch(/stale_fix/);
  });

  it("missing device signals (old clients) are fully ignored", () => {
    const v = evaluateSpoofSignals({ ipDistanceKm: 10, proxyOrHosting: false, accuracyM: null, fixAgeMs: null });
    expect(v.suspicious).toBe(false);
  });
});

describe("travelIsPlausible", () => {
  const min = 60;
  it("allows normal movement and standing still", () => {
    expect(travelIsPlausible(0, 1)).toBe(true);
    expect(travelIsPlausible(0.05, 5)).toBe(true);          // GPS jitter
    expect(travelIsPlausible(30, 40 * min)).toBe(true);      // 45 km/h across town
    expect(travelIsPlausible(180, 120 * min)).toBe(true);    // a fast road trip
    expect(travelIsPlausible(500, 150 * min)).toBe(true);    // a flight, door to door
  });
  it("refuses city hops faster than any road (what the GPS fakers did)", () => {
    expect(travelIsPlausible(352, 53 * min)).toBe(false);    // Benin City -> Abuja in 53 min
    expect(travelIsPlausible(151, 24 * min)).toBe(false);
    expect(travelIsPlausible(395, 48 * min)).toBe(false);    // 499 km/h, just under the old cap
  });
  it("keeps the overall cap for short hops", () => {
    expect(travelIsPlausible(5, 30)).toBe(false);            // 600 km/h
    expect(travelIsPlausible(15, 3 * min)).toBe(true);       // 300 km/h but under 20 km: left to the overall cap
  });
});
