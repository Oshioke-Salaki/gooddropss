import { describe, it, expect } from "vitest";
import type { Drop } from "@/types";
import { candidatesFrom, liveOnMap, seederDropsFrom, FOUND_WITHIN_S } from "@/lib/alwaysOn/facts";

const NOW = 1_800_000_000;
const SEED = "0x5eed000000000000000000000000000000000001";
let n = 1;
function drop(p: Partial<Drop>): Drop {
  return {
    id: BigInt(n++), dropper: "0x00000000000000000000000000000000000000aa", amount: 20n * 10n ** 18n,
    claimer: "0x0000000000000000000000000000000000000000", expiry: NOW + 3600, claimedAt: 0, createdAt: NOW - 100,
    status: 0, lat: 9_070_000, lng: 7_470_000, hint: "", ...p,
  };
}

describe("always-on map facts", () => {
  it("live drops are active, unexpired and on the map", () => {
    const list = [drop({}), drop({ status: 1 }), drop({ expiry: NOW - 1 }), drop({ lat: 0, lng: 0 })];
    expect(liveOnMap(list, NOW)).toEqual([{ lat: 9.07, lng: 7.47 }]);
  });

  it("candidates are places plus recent public finds, never private ones", () => {
    const list = [
      drop({ status: 1, claimedAt: NOW - 100, lat: 9_071_000 }),
      drop({ status: 1, claimedAt: NOW - FOUND_WITHIN_S - 1, lat: 9_072_000 }),
      drop({ status: 1, claimedAt: NOW - 100, lat: 9_073_000, hint: "[P:]secret spot" }),
      drop({ status: 0, lat: 9_074_000 }),
    ];
    const c = candidatesFrom([{ name: "Wuse Market", lat: 9.08, lng: 7.48 }, { name: "Nowhere", lat: 0, lng: 0 }], list, NOW);
    expect(c).toEqual([
      { kind: "place", lat: 9.08, lng: 7.48, name: "Wuse Market" },
      { kind: "found", lat: 9.071, lng: 7.47 },
    ]);
  });

  it("finds only the seeding wallet's tagged drops", () => {
    const list = [
      drop({ dropper: SEED as `0x${string}`, hint: "[C:aon1]Somewhere in Wuse" }),
      drop({ dropper: SEED as `0x${string}`, hint: "no tag" }),
      drop({ hint: "[C:aon1]someone else" }),
      drop({ dropper: SEED.toUpperCase().replace("0X", "0x") as `0x${string}`, hint: "[C:aon2]x", status: 2 }),
    ];
    const s = seederDropsFrom(list, SEED);
    expect(s.map((x) => [x.campaignId, x.active])).toEqual([["aon1", true], ["aon2", false]]);
  });

  it("finds the seeding wallet's cashback drops under the shop's account, with the cashback they pay", () => {
    const list = [
      drop({ dropper: SEED as `0x${string}`, lat: 0, lng: 0, hint: "[P:][K:shop1.7]Cashback at Mama Put" }),
      drop({ lat: 0, lng: 0, hint: "[P:][K:shop1.8]someone else's" }),
    ];
    expect(seederDropsFrom(list, SEED).map((x) => [x.campaignId, x.ref])).toEqual([["cb-shop1", "shop1.7"]]);
  });
});
