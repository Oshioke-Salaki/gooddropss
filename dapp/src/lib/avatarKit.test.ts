import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_LOOK, EXPRESSIVE_FACES, KIT, SLOT_ORDER, TALL_HAIR, isKitId, kitIcon, kitId, kitLayers,
  kitPattern, kitThumb, lockedIn, parseKitId, randomLook, startingLook, unlockLabel,
  type KitLook, type KitSlot,
} from "./avatarKit";
import { isValidAvatarId } from "./avatars";

const PUBLIC = path.join(__dirname, "../../public");
const exists = (url: string) => fs.existsSync(path.join(PUBLIC, url));
const look = (over: Partial<KitLook> = {}): KitLook => ({ ...DEFAULT_LOOK, ...over });

/** A tiny seeded generator, so "random" tests are repeatable. */
function seeded(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 2 ** 32; return seed / 2 ** 32; };
}

describe("kit ids", () => {
  it("round-trips every option in every slot", () => {
    for (const s of SLOT_ORDER) for (const o of KIT[s]) {
      const l = look({ [s]: o.id });
      expect(parseKitId(kitId(l))).toEqual(l);
    }
  });

  it("still reads looks saved before newer slots existed", () => {
    // Saved on 12 Dec 2026, before "details": 13 slots (26 characters).
    const old = kitId(look({ hair: "braids", top: "kaftan-green", beard: "goatee" })).slice(0, 3 + 13 * 2);
    const read = parseKitId(old);
    expect(read).not.toBeNull();
    expect(read).toMatchObject({ hair: "braids", top: "kaftan-green", beard: "goatee", details: "none" });
    expect(isValidAvatarId(old)).toBe(true);
  });

  it("decodes the exact ids the first release saved", () => {
    // Encoded by the deployed catalogue (5d89dcf): face b, tone t1, braids, no beard,
    // GoodDrops tee, no hat, shades, binoculars, orange, map, black hair, smile, black beard.
    const l = parseKitId("k1-01010100" + "0a0002010101000000");   // 13 slots, 26 characters
    expect(l).toMatchObject({ face: "b", tone: "t1", hair: "braids", beard: "none", top: "tee-gd", hat: "none", eyes: "shades", gear: "binoculars", color: "orange", pattern: "map", hairColor: "black", expression: "smile", beardColor: "black", details: "none" });
  });

  it("is stored by the existing avatar endpoint", () => {
    expect(isValidAvatarId(kitId(DEFAULT_LOOK))).toBe(true);
    expect(isValidAvatarId("ex-c01-t1-b1")).toBe(true);
  });

  it("rejects junk, wrong lengths and out-of-range options", () => {
    const good = kitId(DEFAULT_LOOK);
    for (const bad of ["", "k1-", good + "0", good + "00", good.slice(0, -1), good.toUpperCase(), "k2-" + good.slice(3), good.slice(0, 3) + "zz" + good.slice(5)]) {
      expect(isKitId(bad)).toBe(false);
    }
    expect(parseKitId(null)).toBeNull();
  });

  it("has room for every slot's options in two characters", () => {
    for (const s of SLOT_ORDER) expect(KIT[s].length).toBeLessThanOrEqual(36 * 36);
  });

  it("has unique option ids within each slot", () => {
    for (const s of SLOT_ORDER) expect(new Set(KIT[s].map((o) => o.id)).size).toBe(KIT[s].length);
  });
});

describe("art on disk", () => {
  // Any option the studio offers must have every file it draws, at every size.
  it("has every layer for every option, at every size", () => {
    const missing = new Set<string>();
    const faces = KIT.face.map((f) => f.id), tones = KIT.tone.map((t) => t.id);
    for (const px of [48, 512, 1024]) {
      for (const face of faces) for (const tone of tones) {
        for (const s of SLOT_ORDER) for (const o of KIT[s]) {
          for (const url of kitLayers(look({ face, tone, [s]: o.id }), px)) if (!exists(url)) missing.add(url);
        }
        for (const b of KIT.beard) for (const c of KIT.beardColor) {
          for (const url of kitLayers(look({ face, tone, beard: b.id, beardColor: c.id }), px)) if (!exists(url)) missing.add(url);
        }
        // Colour and tall hair under a hat, every combination.
        for (const h of KIT.hair) for (const c of KIT.hairColor) for (const hat of ["none", "bucket"]) {
          for (const url of kitLayers(look({ face, tone, hair: h.id, hairColor: c.id, hat }), px)) if (!exists(url)) missing.add(url);
        }
      }
    }
    expect([...missing]).toEqual([]);
  });

  it("has a tile image for every option the studio shows as a tile", () => {
    const missing: string[] = [];
    for (const face of KIT.face.map((f) => f.id)) for (const tone of KIT.tone.map((t) => t.id)) {
      for (const s of ["tone", "expression", "details", "beard", "top", "hat", "eyes", "gear"] as KitSlot[]) {
        if (s === "expression" && !EXPRESSIVE_FACES.has(face)) continue;
        for (const o of KIT[s]) {
          const url = kitThumb(s, o.id, look({ face, tone }));
          if (url && !exists(url)) missing.push(url);
        }
      }
      for (const h of KIT.hair) for (const c of KIT.hairColor) {
        const url = kitThumb("hair", h.id, look({ face, tone, hairColor: c.id }));
        if (url && !exists(url)) missing.push(url);
      }
      for (const b of KIT.beard) for (const c of KIT.beardColor) {
        const url = kitThumb("beard", b.id, look({ face, tone, beardColor: c.id }));
        if (url && !exists(url)) missing.push(url);
      }
    }
    for (const p of KIT.pattern) { const url = kitPattern(p.id, 128); if (url && !exists(url)) missing.push(url); }
    for (const t of ["skin", "hair", "face", "beard", "top", "hat", "eyes", "gear", "backdrop"]) if (!exists(kitIcon(t))) missing.push(kitIcon(t));
    expect(missing).toEqual([]);
  });

  it("uses the small files for list-sized avatars and the large ones for sharing", () => {
    expect(kitLayers(DEFAULT_LOOK, 40).every((u) => u.includes("/kit/sm/"))).toBe(true);
    expect(kitLayers(DEFAULT_LOOK, 1024).every((u) => u.includes("/kit/lg/"))).toBe(true);
  });
});

describe("layering", () => {
  it("stacks backdrop, body, then worn items with the hat on top", () => {
    const urls = kitLayers(look({ pattern: "map", beard: "goatee", top: "hoodie", gear: "compass", hair: "locs", eyes: "shades", hat: "cap" }));
    const order = ["bg/map", "base/", "beard/goatee", "top/hoodie", "gear/compass", "hair/locs", "eyes/shades", "hat/cap"];
    const at = order.map((k) => urls.findIndex((u) => u.includes(k)));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("trims tall hair under a hat, and only tall hair", () => {
    for (const h of KIT.hair) {
      const urls = kitLayers(look({ hair: h.id, hat: "beanie" }));
      const trimmed = urls.some((u) => u.includes(`hair/${h.id}-hat`));
      expect(trimmed).toBe(TALL_HAIR.has(h.id));
    }
    expect(kitLayers(look({ hair: "afro", hat: "none" })).some((u) => u.includes("afro-hat"))).toBe(false);
  });

  it("repaints the body's own crop when hair isn't black", () => {
    expect(kitLayers(look({ hairColor: "blonde", hair: "none" })).some((u) => u.includes("hair/crop-blonde"))).toBe(true);
    expect(kitLayers(look({ hairColor: "black" })).some((u) => u.includes("hair/crop"))).toBe(false);
  });

  it("draws expressions only on faces that have them", () => {
    expect(kitLayers(look({ face: "a", expression: "wink" })).some((u) => u.includes("face/wink-a-"))).toBe(true);
    expect(kitLayers(look({ face: "b", expression: "wink" })).some((u) => u.includes("/face/"))).toBe(false);
  });

  it("adds no layer for the white tee or for 'none'", () => {
    expect(kitLayers(look({ top: "tee", hat: "none", eyes: "none", gear: "none", beard: "none", pattern: "none" }))).toHaveLength(1);
  });
});

describe("earned items", () => {
  it("locks each item until its find count", () => {
    const l = look({ gear: "goldbinos" });
    expect(lockedIn(l, 9).map(([, o]) => o.id)).toEqual(["goldbinos"]);
    expect(lockedIn(l, 10)).toEqual([]);
  });

  it("says what's needed in plain words", () => {
    expect(unlockLabel({ id: "x", name: "x", finds: 1 })).toBe("Find your first drop");
    expect(unlockLabel({ id: "x", name: "x", finds: 10 })).toBe("Find 10 drops");
  });

  it("never shuffles onto a locked item, or goggles under a hat", () => {
    const rand = seeded(7);
    for (let i = 0; i < 500; i++) {
      const l = randomLook(0, rand);
      expect(lockedIn(l, 0)).toEqual([]);
      expect(l.eyes === "goggles" && l.hat !== "none").toBe(false);
      expect(l.beardColor).toBe(l.hairColor);
    }
  });
});

describe("starting look", () => {
  it("opens a saved look as saved", () => {
    const saved = look({ hair: "braids", top: "kaftan-green" });
    expect(startingLook(kitId(saved), "0xabc")).toEqual(saved);
  });

  it("carries an explorer's skin tone and background over", () => {
    const l = startingLook("ex-c03-t4-b3", "0xabc", { tone: "t4", background: "b3" });
    expect(l.tone).toBe("t4");
    expect(l.color).toBe("mint");
  });

  it("is the same every time for the same person, and never locked", () => {
    const a = startingLook(null, "0x1234567890abcdef1234567890abcdef12345678");
    expect(startingLook(null, "0x1234567890ABCDEF1234567890ABCDEF12345678")).toEqual(a);
    expect(lockedIn(a, 0)).toEqual([]);
  });
});
