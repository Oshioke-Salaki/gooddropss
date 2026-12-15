import { describe, it, expect } from "vitest";
import { spendNearby, shopSubline, PAY_RADIUS_M, SPEND_RADIUS_M } from "./spendNearby";
import type { Spot } from "@/types";

// Lafia, where several real shops sit within a few hundred metres.
const HERE = { lat: 8.4750, lng: 8.5540 };
// ~1 m of latitude in degrees.
const M = 1 / 111_320;

function shop(id: string, northM: number, extra: Partial<Spot> = {}): Spot {
  return {
    id, name: `Shop ${id}`, description: "", category: "food", discount: "",
    wallet: "0x0000000000000000000000000000000000000001",
    ownerAddress: "0x0000000000000000000000000000000000000002",
    lat: HERE.lat + northM * M, lng: HERE.lng, createdAt: 0, ...extra,
  };
}

describe("spendNearby", () => {
  it("lists the closest live shops first, at most three", () => {
    const spots = [shop("far", 4000), shop("near", 50), shop("mid", 900), shop("next", 300)];
    const got = spendNearby(spots, HERE);
    expect(got.map((s) => s.spot.id)).toEqual(["near", "next", "mid"]);
    expect(Math.round(got[0].distanceM)).toBe(50);
  });

  it("only offers Pay where the pay sheet would unlock it", () => {
    const got = spendNearby([shop("in", PAY_RADIUS_M - 5), shop("out", PAY_RADIUS_M + 5)], HERE);
    expect(got.find((s) => s.spot.id === "in")?.payHere).toBe(true);
    expect(got.find((s) => s.spot.id === "out")?.payHere).toBe(false);
  });

  it("leaves out shops that aren't live", () => {
    const spots = [
      shop("pending", 10, { status: "pending" }),
      shop("paused", 20, { status: "paused" }),
      shop("suspended", 30, { status: "suspended" }),
      shop("legacy", 40), // no status: grandfathered as live
      shop("active", 60, { status: "active" }),
    ];
    expect(spendNearby(spots, HERE).map((s) => s.spot.id)).toEqual(["legacy", "active"]);
  });

  it("leaves out shops beyond the radius and broken coordinates", () => {
    const spots = [
      shop("edge", SPEND_RADIUS_M - 10),
      shop("beyond", SPEND_RADIUS_M + 10),
      shop("nan", 0, { lat: NaN }),
      shop("null-island", 0, { lat: 0, lng: 0 }),
    ];
    expect(spendNearby(spots, HERE).map((s) => s.spot.id)).toEqual(["edge"]);
  });

  it("returns nothing without a position", () => {
    expect(spendNearby([shop("a", 10)], null)).toEqual([]);
    expect(spendNearby([shop("a", 10)], { lat: NaN, lng: 1 })).toEqual([]);
  });

  it("lists a shop once even if the feed repeats it", () => {
    expect(spendNearby([shop("a", 10), shop("a", 10)], HERE)).toHaveLength(1);
  });

  it("breaks distance ties by name so the order never jumps", () => {
    const got = spendNearby([shop("b", 100, { name: "Zed" }), shop("a", 100, { name: "Ade" })], HERE);
    expect(got.map((s) => s.spot.name)).toEqual(["Ade", "Zed"]);
  });

  it("honours a custom radius and count", () => {
    const spots = [shop("a", 100), shop("b", 200), shop("c", 300)];
    expect(spendNearby(spots, HERE, { max: 1 }).map((s) => s.spot.id)).toEqual(["a"]);
    expect(spendNearby(spots, HERE, { radiusM: 150 }).map((s) => s.spot.id)).toEqual(["a"]);
  });
});

describe("shopSubline", () => {
  it("prefers the place name, else the category", () => {
    expect(shopSubline(shop("a", 0, { placeName: " Gimare, Lafia " }))).toBe("Gimare, Lafia");
    expect(shopSubline(shop("a", 0, { category: "services" }))).toBe("Services");
    expect(shopSubline(shop("a", 0, { category: "" }))).toBe("Shop");
  });
});
