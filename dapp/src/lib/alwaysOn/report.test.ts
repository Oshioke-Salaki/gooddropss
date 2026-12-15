import { describe, expect, it } from "vitest";
import { DROP_STATUS, type Drop } from "@/types";
import { DEFAULTS, type AonCampaign } from "@/lib/alwaysOn/config";
import { areaOf, buildReport, campaignDrops, firstFinds, gOf } from "@/lib/alwaysOn/report";

const SEEDER = "0x7365411df304193fb0bd38dff86ade6515181e2f";
const A = "0x00000000000000000000000000000000000000a1";
const A2 = "0x00000000000000000000000000000000000000a2"; // A's second wallet
const B = "0x00000000000000000000000000000000000000b1";
const C = "0x00000000000000000000000000000000000000c1";
const ZERO = "0x0000000000000000000000000000000000000000";
const WEI = 10n ** 18n;
const NOW = Date.parse("2026-12-20T12:00:00Z") / 1000;
const DAY = 86_400;

const campaign: AonCampaign = {
  ...DEFAULTS, name: "Mama Put Kitchen", description: "10% off", areas: [{ kind: "city", cityId: "kaduna" }],
  id: "aontest1", sponsor: "0x1111111111111111111111111111111111111111", status: "active", createdAt: NOW - 10 * DAY, updatedAt: NOW - 10 * DAY,
};

let nextId = 1n;
function drop(p: Partial<Drop> & { claimer?: `0x${string}` }): Drop {
  const createdAt = p.createdAt ?? NOW - 5 * DAY;
  return {
    id: nextId++, dropper: SEEDER as `0x${string}`, amount: 50n * WEI, claimer: ZERO as `0x${string}`, expiry: createdAt + DAY,
    claimedAt: 0, createdAt, status: DROP_STATUS.Active, lat: 10.5, lng: 7.4, hint: "[C:aontest1]Somewhere in Kaduna", ...p,
  };
}
const found = (by: string, at: number, extra: Partial<Drop> = {}) =>
  drop({ status: DROP_STATUS.Claimed, claimer: by as `0x${string}`, claimedAt: at, createdAt: at - 3600, ...extra });
const roots = new Map([[A, A], [A2, A], [B, B], [C, C]]);

describe("impact report", () => {
  it("starts empty and honest", () => {
    const r = buildReport({ campaign, drops: [], rootOf: roots, firstFindOf: new Map(), nowS: NOW });
    expect(r).toMatchObject({ people: 0, gFound: 0, dropsFound: 0, dropsPlaced: 0, costPerPersonG: null, findRate: null, since: null, busiest: null, newPeople: 0, returningPeople: 0 });
    expect(r.days).toEqual([]);
    expect(r.areas).toEqual([]);
  });

  it("counts a person once across their wallets", () => {
    const drops = [found(A, NOW - 3 * DAY), found(A2, NOW - 2 * DAY), found(B, NOW - DAY)];
    const r = buildReport({ campaign, drops, rootOf: roots, firstFindOf: firstFinds(drops, roots), nowS: NOW });
    expect(r.people).toBe(2);
    expect(r.dropsFound).toBe(3);
    expect(r.gFound).toBe(150);
    expect(r.costPerPersonG).toBe(75);
    expect(r.returningPeople).toBe(1); // A found two
  });

  it("knows who found their first drop here", () => {
    const elsewhere = drop({ status: DROP_STATUS.Claimed, claimer: B as `0x${string}`, claimedAt: NOW - 30 * DAY, hint: "other", dropper: C as `0x${string}` });
    const mine = [found(A, NOW - 2 * DAY), found(B, NOW - DAY)];
    const r = buildReport({ campaign, drops: mine, rootOf: roots, firstFindOf: firstFinds([elsewhere, ...mine], roots), nowS: NOW });
    expect(r.newPeople).toBe(1); // A is new; B had found a drop before
  });

  it("leaves drops still out of the find rate, and counts expired ones as unfound", () => {
    const drops = [
      found(A, NOW - 2 * DAY),
      drop({ status: DROP_STATUS.Reclaimed }),
      drop({ createdAt: NOW - 2 * DAY, expiry: NOW - DAY }),   // expired, not yet taken back
      drop({ createdAt: NOW - 3600, expiry: NOW + 3600 }),     // still out
    ];
    const r = buildReport({ campaign, drops, rootOf: roots, firstFindOf: new Map(), nowS: NOW });
    expect(r).toMatchObject({ dropsPlaced: 4, dropsFound: 1, dropsUnfound: 2, dropsLive: 1 });
    expect(r.findRate).toBeCloseTo(1 / 3);
  });

  it("fills every day from the first drop, on Nigeria time", () => {
    const lateNight = Date.parse("2026-12-18T23:30:00Z") / 1000; // 00:30 on the 19th in Lagos
    const drops = [found(A, lateNight, { createdAt: Date.parse("2026-12-16T09:00:00Z") / 1000 })];
    const r = buildReport({ campaign, drops, rootOf: roots, firstFindOf: new Map(), nowS: NOW });
    expect(r.days.map((d) => d.day)).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(r.days.find((d) => d.day === "2026-12-19")).toMatchObject({ found: 1, g: 50, people: 1 });
    expect(r.hours[0]).toBe(1);
  });

  it("keeps the daily chart to the last 92 days", () => {
    const r = buildReport({ campaign, drops: [drop({ createdAt: NOW - 400 * DAY })], rootOf: roots, firstFindOf: new Map(), nowS: NOW });
    expect(r.days).toHaveLength(92);
    expect(r.days.at(-1)!.day).toBe("2026-12-20");
  });

  it("breaks results down by area, busiest first", () => {
    const drops = [
      found(A, NOW - DAY, { hint: "[C:aontest1]Somewhere in Barnawa" }),
      found(B, NOW - DAY, { hint: "[C:aontest1]Somewhere in Barnawa" }),
      found(C, NOW - DAY),
      drop({ hint: "[C:aontest1]Somewhere in Kaduna" }),
    ];
    const r = buildReport({ campaign, drops, rootOf: roots, firstFindOf: new Map(), nowS: NOW });
    expect(r.areas).toEqual([
      { label: "Barnawa", placed: 2, found: 2, g: 100, people: 2 },
      { label: "Kaduna", placed: 2, found: 1, g: 50, people: 1 },
    ]);
  });

  it("names the busiest three hours once there are enough finds", () => {
    const at = (h: number) => Date.parse(`2026-12-19T${String(h - 1).padStart(2, "0")}:10:00Z`) / 1000; // Lagos hour h
    const few = [found(A, at(18)), found(B, at(18))];
    expect(buildReport({ campaign, drops: few, rootOf: roots, firstFindOf: new Map(), nowS: NOW }).busiest).toBeNull();
    const many = [found(A, at(9)), found(B, at(17)), found(C, at(18)), found(A, at(18)), found(B, at(19)), found(C, at(12))];
    expect(buildReport({ campaign, drops: many, rootOf: roots, firstFindOf: new Map(), nowS: NOW }).busiest).toEqual({ from: 17, to: 20 });
  });

  it("never carries a wallet address or the sponsor", () => {
    const drops = [found(A, NOW - DAY), found(B, NOW - DAY)];
    const json = JSON.stringify(buildReport({ campaign, drops, rootOf: roots, firstFindOf: new Map(), nowS: NOW }));
    expect(json).not.toMatch(/0x[0-9a-f]{40}/i);
    expect(json).not.toContain("lat");
  });

  it("finds only this campaign's drops", () => {
    const mine = drop({});
    const known = drop({ hint: "Near the market" });
    const other = drop({ hint: "[C:aonother]Somewhere in Kaduna" });
    const notSeeder = drop({ dropper: A as `0x${string}` });
    const got = campaignDrops([mine, known, other, notSeeder], "aontest1", SEEDER.toUpperCase(), new Set([known.id.toString()]));
    expect(got).toEqual([mine, known]);
  });

  it("reads the area out of a clue", () => {
    expect(areaOf("[C:aontest1]Somewhere in Barnawa", "aontest1")).toBe("Barnawa");
    expect(areaOf("[C:aontest1]Near Kakuri Market", "aontest1")).toBe("Kakuri Market");
    expect(areaOf("[C:aontest1]", "aontest1")).toBe("Other");
    expect(gOf(1234567890000000000n)).toBe(1.23);
  });
});
