import { describe, it, expect } from "vitest";
import { filterBadges, categoryCounts, fold, isClose, DEFAULT_QUERY, type WallItem } from "@/lib/badgeWall";

const b = (over: Partial<WallItem> & { id: string }): WallItem => ({
  name: over.id, description: "", earned: false, earnedAt: null, holders: 0, tier: "common", category: "hunting", progress: null, ...over,
});
const wall: WallItem[] = [
  b({ id: "a", name: "First Hunt", earned: true, earnedAt: 10, holders: 900 }),
  b({ id: "b", name: "Local Favourite", description: "50 customers", tier: "epic", category: "shops", holders: 2, progress: { have: 40, need: 50 } }),
  b({ id: "c", name: "Café Crawl", tier: "rare", category: "shops", earned: true, earnedAt: 20, holders: 30 }),
  b({ id: "d", name: "Festival Maker", tier: "mythic", category: "events", holders: 0, progress: { have: 1, need: 3 } }),
  b({ id: "e", name: "Main Stage", tier: "legendary", category: "events", holders: 1, progress: { have: 0, need: 200 } }),
];
const q = (over: Partial<typeof DEFAULT_QUERY>) => ({ ...DEFAULT_QUERY, ...over });
const ids = (xs: WallItem[]) => xs.map((x) => x.id);

describe("badge wall", () => {
  it("fold drops accents and case", () => {
    expect(fold("Café FAVOURITE")).toBe("cafe favourite");
  });

  it("search matches name, description, tier and category, all words, accent-free", () => {
    expect(ids(filterBadges(wall, q({ q: "cafe" })))).toEqual(["c"]);
    expect(ids(filterBadges(wall, q({ q: "  customers  " })))).toEqual(["b"]);
    expect(ids(filterBadges(wall, q({ q: "mythic" })))).toEqual(["d"]);
    expect(ids(filterBadges(wall, q({ q: "shops epic" })))).toEqual(["b"]);
    expect(ids(filterBadges(wall, q({ q: "nothing-like-this" })))).toEqual([]);
  });

  it("category and status filters", () => {
    expect(ids(filterBadges(wall, q({ category: "events" }))).sort()).toEqual(["d", "e"]);
    expect(ids(filterBadges(wall, q({ status: "earned" }))).sort()).toEqual(["a", "c"]);
    expect(ids(filterBadges(wall, q({ status: "locked" }))).sort()).toEqual(["b", "d", "e"]);
    expect(ids(filterBadges(wall, q({ status: "close" }))).sort()).toEqual(["b", "d"]);
  });

  it("almost there means started, not finished, not earned", () => {
    expect(isClose(wall[1])).toBe(true);
    expect(isClose(wall[4])).toBe(false);
    expect(isClose(wall[0])).toBe(false);
  });

  it("default order: earned newest first, then closest to done", () => {
    expect(ids(filterBadges(wall, DEFAULT_QUERY))).toEqual(["c", "a", "b", "d", "e"]);
  });

  it("rarest first: tier, then fewest holders; A to Z by name", () => {
    expect(ids(filterBadges(wall, q({ sort: "rarest" })))).toEqual(["d", "e", "b", "c", "a"]);
    expect(ids(filterBadges(wall, q({ sort: "az" })))).toEqual(["c", "d", "a", "b", "e"]);
  });

  it("doesn't reorder the caller's array", () => {
    const copy = [...wall];
    filterBadges(wall, q({ sort: "az" }));
    expect(wall).toEqual(copy);
  });

  it("category counts: all first, then only categories that exist, in order", () => {
    expect(categoryCounts(wall)).toEqual([
      { id: "all", earned: 2, total: 5 },
      { id: "hunting", earned: 1, total: 1 },
      { id: "events", earned: 0, total: 2 },
      { id: "shops", earned: 1, total: 2 },
    ]);
    expect(categoryCounts([])).toEqual([{ id: "all", earned: 0, total: 0 }]);
  });

  it("handles a thousand badges quickly", () => {
    const many = Array.from({ length: 1000 }, (_, i) => b({ id: `x${i}`, name: `Badge ${i}`, holders: i % 50, tier: ["common", "rare", "epic"][i % 3] }));
    const t = performance.now();
    for (let i = 0; i < 20; i++) filterBadges(many, q({ q: "badge 9", sort: "rarest" }));
    expect(performance.now() - t).toBeLessThan(500);
  });
});
