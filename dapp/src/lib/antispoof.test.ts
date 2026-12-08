import { describe, it, expect } from "vitest";
import { connectionIsFarAway, evaluateSpoofSignals, IP_HARD_KM, IP_SOFT_KM, travelIsPlausible } from "@/lib/antispoof";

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
  it("refuses the quick town-to-town hops a GPS faker makes", () => {
    expect(travelIsPlausible(151, 42 * min)).toBe(false);    // 216 km/h: under the old 250 limit
    expect(travelIsPlausible(14.3, 188)).toBe(false);        // 274 km/h over 14 km
    expect(travelIsPlausible(5.1, 87)).toBe(false);          // 209 km/h over 5 km
    expect(travelIsPlausible(2.5, 60)).toBe(false);          // 150 km/h over 2.5 km
  });
  it("allows a highway drive and short hops with GPS jitter", () => {
    expect(travelIsPlausible(12, 7 * min)).toBe(true);       // 103 km/h
    expect(travelIsPlausible(1.5, 30)).toBe(true);           // under 2 km: only the overall cap
    expect(travelIsPlausible(5, 30)).toBe(false);            // 600 km/h
  });
});

describe("connectionIsFarAway", () => {
  it("refuses a connection on another continent", () => {
    expect(connectionIsFarAway(11017)).toBe(true);           // Indonesia to Abuja
    expect(connectionIsFarAway(6000)).toBe(true);
  });
  it("lets proxy browsers, carrier IPs and unknowns through", () => {
    expect(connectionIsFarAway(4840)).toBe(false);           // Opera Mini via Europe
    expect(connectionIsFarAway(535)).toBe(false);            // carrier IP in another city
    expect(connectionIsFarAway(null)).toBe(false);           // geo lookup failed
  });
});
