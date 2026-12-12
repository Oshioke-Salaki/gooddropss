import { describe, it, expect } from "vitest";
import { coverage, statusOf, type CoverageDrop, type CoverageHunter } from "./coverage";

const NOW = 1_800_000_000;
const DAY = 86_400;
// Two spots ~10 km apart in Lagos.
const YABA = { lat: 6.509, lng: 3.378 };
const LEKKI = { lat: 6.439, lng: 3.47 };

const hunter = (p = YABA, agoDays = 1): CoverageHunter => ({ ...p, ts: NOW - agoDays * DAY });
const drop = (o: Partial<CoverageDrop> & { at?: { lat: number; lng: number } } = {}): CoverageDrop => {
  const { at = YABA, ...rest } = o;
  return { lat: at.lat, lng: at.lng, amountG: 50, createdAt: NOW - 3600, claimedAt: 0, expiry: NOW + 3600, status: 0, ...rest };
};
const run = (hunters: CoverageHunter[], drops: CoverageDrop[], places = [{ name: "Yaba Market", ...YABA }]) =>
  coverage({ hunters, drops, places, nowSec: NOW });

describe("coverage", () => {
  it("flags players with nothing to find, and names the place", () => {
    const [a] = run([hunter(), hunter()], []);
    expect(a).toMatchObject({ label: "Yaba Market", players: 2, live: 0, status: "needs" });
  });

  it("counts recent fast finds as demand even with no opted-in players", () => {
    const finds = Array.from({ length: 3 }, () => drop({ status: 1, claimedAt: NOW - DAY, createdAt: NOW - DAY - 600 }));
    const [a] = run([], finds);
    expect(a.finds).toBe(3);
    expect(a.medianFindMins).toBe(10);
    expect(a.status).toBe("needs");
  });

  it("calls an area oversupplied when drops keep expiring unfound", () => {
    const expired = Array.from({ length: 4 }, () => drop({ expiry: NOW - DAY }));
    expect(run([], expired)[0].status).toBe("oversupplied");
  });

  it("is healthy when live drops match the players", () => {
    const [a] = run([hunter()], [drop()]);
    expect(a.status).toBe("healthy");
    expect(a.live).toBe(1);
  });

  it("is low when far more demand than live drops", () => {
    expect(statusOf({ players: 3, finds: 4, medianFindMins: 20, live: 1, expiredUnfound: 0 })).toBe("low");
  });

  it("ignores stale players, old history and private drops", () => {
    const areas = run([hunter(YABA, 9)], [
      drop({ status: 1, claimedAt: NOW - 40 * DAY }),
      drop({ at: { lat: 0, lng: 0 } }),
    ]);
    expect(areas.reduce((s, a) => s + a.players + a.finds + a.live, 0)).toBe(0);
  });

  it("keeps areas apart and leads with the biggest need", () => {
    const areas = run([hunter(LEKKI), hunter(LEKKI), hunter(LEKKI), hunter(YABA)], [drop()]);
    expect(areas).toHaveLength(2);
    expect(areas[0].status).toBe("needs");
    expect(areas[0].players).toBe(3);
    expect(areas[0].label).toMatch(/6\.4\d\d, 3\.4\d\d/); // no named place within 3 km
  });

  it("never exposes who: only counts per area", () => {
    const [a] = run([hunter()], []);
    expect(Object.keys(a).sort()).toEqual(["expiredUnfound", "finds", "gap", "key", "label", "lat", "live", "liveG", "lng", "medianFindMins", "players", "status"]);
  });
});
