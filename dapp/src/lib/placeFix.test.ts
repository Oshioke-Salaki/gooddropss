import { describe, it, expect } from "vitest";
import { placesToFix, nearbyPlaces, sameAs, shortDistance } from "@/lib/placeFix";
import { isPlaceholderPoint } from "@/lib/landmarks";
import type { Landmark } from "@/types";

const ME = "0xaaaa000000000000000000000000000000000001";
let n = 0;
const place = (over: Partial<Landmark>): Landmark => ({
  id: `id-${++n}`, name: "Place", category: "landmark", lat: 8.4745, lng: 8.556,
  createdBy: "0xbbbb000000000000000000000000000000000002", createdAt: 1_000 + n, updatedAt: 1_000 + n,
  status: "active", ...over,
});

describe("placesToFix", () => {
  const asked = { reason: "person" as const, at: 1 };
  it("lists only my live places that were asked about, oldest first", () => {
    const newer = place({ createdBy: ME, renameAsk: asked, createdAt: 9 });
    const older = place({ createdBy: ME, renameAsk: asked, createdAt: 5 });
    const list = [
      newer, older,
      place({ createdBy: ME }),                                   // not asked
      place({ renameAsk: asked }),                                 // someone else's
      place({ createdBy: ME, renameAsk: asked, status: "hidden" }), // off the map
    ];
    expect(placesToFix(list, ME.toUpperCase().replace("0X", "0x"), new Set()).map((p) => p.id)).toEqual([older.id, newer.id]);
  });
  it("leaves out places just fixed, and is empty when signed out", () => {
    const p = place({ createdBy: ME, renameAsk: asked });
    expect(placesToFix([p], ME, new Set([p.id]))).toEqual([]);
    expect(placesToFix([p], undefined, new Set())).toEqual([]);
  });
});

describe("nearbyPlaces", () => {
  it("returns good places within 400 m, closest first, at most 3", () => {
    const me = place({});
    const at = (m: number, extra: Partial<Landmark> = {}) => place({ lat: me.lat + m / 111_320, ...extra });
    const a = at(50), b = at(120), c = at(300), d = at(390), far = at(900);
    const flagged = at(10, { renameAsk: { reason: "vague", at: 1 } });
    const hidden = at(20, { status: "hidden" });
    expect(nearbyPlaces(me, [d, far, c, a, b, flagged, hidden, me]).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
  });
});

describe("sameAs", () => {
  it("matches a place with the same name close by, ignoring case and punctuation", () => {
    const mine = place({ name: "Richard" });
    const known = place({ name: "Karji Junction", lat: mine.lat + 0.0005 });
    expect(sameAs(mine, "karji  junction.", [mine, known])?.id).toBe(known.id);
  });
  it("doesn't match far away or a different name", () => {
    const mine = place({ name: "Richard" });
    const farOne = place({ name: "Karji Junction", lat: mine.lat + 0.01 });
    expect(sameAs(mine, "Karji Junction", [mine, farOne])).toBeNull();
    expect(sameAs(mine, "Barnawa Junction", [mine, farOne])).toBeNull();
    expect(sameAs(mine, "", [mine, farOne])).toBeNull();
  });
});

describe("shortDistance / isPlaceholderPoint", () => {
  it("formats metres and kilometres", () => {
    expect(shortDistance(4)).toBe("10 m");
    expect(shortDistance(123)).toBe("120 m");
    expect(shortDistance(5_240)).toBe("5.2 km");
  });
  it("knows the map's opening spot and 0,0", () => {
    expect(isPlaceholderPoint(20, 0)).toBe(true);
    expect(isPlaceholderPoint(20.004, -0.003)).toBe(true);
    expect(isPlaceholderPoint(0, 0)).toBe(true);
    expect(isPlaceholderPoint(8.47, 8.55)).toBe(false);
  });
});
