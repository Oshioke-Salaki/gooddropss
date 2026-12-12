// The GoodDrops avatar kit: build your own hunter from layers.
//
// One illustrated body (two faces, four skin tones) and transparent layers for
// everything worn on it, all drawn on the same pose so any mix lines up. A look
// is stored as one short string, `k1-` plus two characters per slot in
// SLOT_ORDER (each the option's index in base 36, so up to 1296 per slot), so the existing signed save endpoint
// and profile storage carry it unchanged. Explorer ids (`ex-…`, lib/avatars)
// keep working: people who never rebuild their avatar see no change.
//
// Art lives in /public/avatars/kit, built by scripts/avatar-kit-build.mjs:
//   base/{face}-{tone}.webp      the body
//   {slot}/{option}.webp         one layer per option (none = no file)
//   bg/{pattern}.webp            white pattern drawn over the background colour
// Every file has a 128px twin under sm/ for avatars drawn at 64px or less, and
// a 1024px one under lg/ for share images.

export type KitSlot =
  | "face" | "tone" | "expression" | "details" | "hair" | "hairColor" | "beardColor" | "beard" | "top" | "hat" | "eyes" | "gear" | "color" | "pattern";

export interface KitOption {
  id: string;
  name: string;
  /** Swatch for colour pickers (tone, hair and background colour). */
  swatch?: string;
  /** Earned, not given: unlocks after this many drops found. */
  finds?: number;
  /**
   * Colourways of one item share a style (the plain item's id). The studio
   * shows one tile per style and a colour row for the style you're wearing.
   */
  style?: string;
}

const CLOTH: Record<string, [string, string]> = {
  white: ["White", "#F4F4F2"], black: ["Black", "#2A2C36"], orange: ["Orange", "#FF9825"], blue: ["Blue", "#2727E2"],
  red: ["Red", "#E0453A"], green: ["Green", "#2F8F5B"], olive: ["Olive", "#6B7A3A"], mint: ["Mint", "#6FD9B8"],
  lilac: ["Lilac", "#B38BEA"], sand: ["Sand", "#D9C29A"], navy: ["Navy", "#1F2A5A"], maroon: ["Maroon", "#7A2335"],
  pink: ["Pink", "#F28BB0"], yellow: ["Yellow", "#F2C230"], indigo: ["Indigo", "#26346B"], denim: ["Denim", "#4F72A6"],
  tan: ["Tan", "#C9A878"], jade: ["Jade", "#3C9C8A"], print: ["Print", "#E07A2C"],
  gold: ["Gold", "#C9A24A"], silver: ["Silver", "#C8C9CF"], light: ["Light wash", "#9DBEE2"],
  teal: ["Teal", "#1FA39A"], berry: ["Berry", "#D6417A"], violet: ["Violet", "#7B5BD6"], sunset: ["Sunset", "#E8505B"],
  brown: ["Brown", "#6A4A2E"], rose: ["Rose", "#E0607E"],
};

/** More colours of an item that's already in the list (appended later: ids are positions). */
function more(style: string, name: string, colours: string[], extra: Partial<KitOption> = {}): KitOption[] {
  return colours.map((c) => ({ id: `${style}-${c}`, name: `${name}, ${CLOTH[c][0].toLowerCase()}`, swatch: CLOTH[c][1], style, ...extra }));
}

/**
 * An item and its colourways. The first colour is the drawing's own (id = the
 * style); the rest are `${style}-${colour}` files made by the build.
 */
function item(style: string, name: string, colours: string[], extra: Partial<KitOption> = {}): KitOption[] {
  return colours.map((c, i) => ({
    id: i === 0 ? style : `${style}-${c}`,
    name: i === 0 ? name : `${name}, ${CLOTH[c][0].toLowerCase()}`,
    swatch: CLOTH[c][1],
    style,
    ...extra,
  }));
}

export const KIT: Record<KitSlot, KitOption[]> = {
  face: [
    { id: "a", name: "Male" },
    { id: "b", name: "Female" },
  ],
  expression: [
    { id: "smile", name: "Smile" },
    { id: "wink", name: "Wink" },
    { id: "wow", name: "Found it" },
  ],
  tone: [
    { id: "t0", name: "Fair", swatch: "#F6D9C6" },
    { id: "t1", name: "Light", swatch: "#EDC39C" },
    { id: "t2", name: "Medium", swatch: "#D49A68" },
    { id: "t3", name: "Brown", swatch: "#A2663C" },
    { id: "t4", name: "Deep", swatch: "#5B3620" },
  ],
  hair: [
    { id: "none", name: "Short crop" },
    { id: "braids", name: "Box braids" },
    { id: "locs", name: "Locs" },
    { id: "afro", name: "Afro" },
    { id: "bantu", name: "Bantu knots" },
    { id: "hightop", name: "High-top" },
    { id: "puffs", name: "Puffs" },
    { id: "sidepart", name: "Side part" },
    { id: "long", name: "Long" },
    { id: "wavy", name: "Wavy" },
  ],
  beardColor: [
    { id: "black", name: "Black", swatch: "#1B1714" },
    { id: "brown", name: "Brown", swatch: "#6E4528" },
    { id: "blonde", name: "Blonde", swatch: "#E2BC72" },
    { id: "auburn", name: "Auburn", swatch: "#A5442A" },
    { id: "silver", name: "Silver", swatch: "#C9C9CF" },
    { id: "platinum", name: "Platinum", swatch: "#EFE6CF" },
    { id: "pink", name: "Pink", swatch: "#F08DC0" },
    { id: "blue", name: "Blue", swatch: "#5B92EE" },
    { id: "purple", name: "Purple", swatch: "#A27BE3" },
    { id: "green", name: "Green", swatch: "#4FBF8A" },
  ],
  hairColor: [
    { id: "black", name: "Black", swatch: "#1B1714" },
    { id: "brown", name: "Brown", swatch: "#6E4528" },
    { id: "blonde", name: "Blonde", swatch: "#E2BC72" },
    { id: "auburn", name: "Auburn", swatch: "#A5442A" },
    { id: "silver", name: "Silver", swatch: "#C9C9CF" },
    { id: "platinum", name: "Platinum", swatch: "#EFE6CF" },
    { id: "pink", name: "Pink", swatch: "#F08DC0" },
    { id: "blue", name: "Blue", swatch: "#5B92EE" },
    { id: "purple", name: "Purple", swatch: "#A27BE3" },
    { id: "green", name: "Green", swatch: "#4FBF8A" },
  ],
  beard: [
    { id: "none", name: "Clean shaven" },
    { id: "goatee", name: "Goatee" },
    { id: "full", name: "Full beard" },
    { id: "stubble", name: "Stubble" },
    { id: "moustache", name: "Moustache" },
    { id: "circle", name: "Circle beard" },
  ],
  top: [
    ...item("tee", "Tee", ["white", "black", "red", "green", "mint", "lilac", "yellow", "pink", "navy"]),
    { id: "tee-orange", name: "Tee, orange", swatch: "#FF9825", style: "tee" },
    ...item("tee-gd", "GoodDrops tee", ["blue", "black"]),
    ...item("vest", "Field vest", ["orange", "olive", "black", "sand", "navy"]),
    ...item("bomber", "Bomber", ["blue", "black", "olive", "red", "maroon"]),
    ...item("hoodie", "Hoodie", ["mint", "black", "orange", "blue", "lilac", "red", "sand"]),
    ...item("kaftan", "Kaftan", ["indigo", "green", "maroon", "orange"]),
    ...item("denim", "Denim jacket", ["denim", "black"]),
    ...item("windbreaker", "Windbreaker", ["orange"]),
    ...item("puffer", "Puffer", ["black", "orange", "blue", "red", "sand"]),
    ...more("windbreaker", "Windbreaker", ["teal", "berry"]),
    ...more("denim", "Denim jacket", ["light"]),
  ],
  hat: [
    { id: "none", name: "No hat" },
    ...item("bucket", "Bucket hat", ["tan", "black", "olive", "orange", "navy"]),
    ...item("safari", "Safari hat", ["tan"]),
    ...item("cap", "Cap", ["blue", "black", "orange", "red", "green"]),
    ...item("beanie", "Beanie", ["orange", "blue", "black", "red", "mint", "yellow"]),
    ...item("wrap", "Head wrap", ["print", "jade"]),
    { id: "goldsafari", name: "Gold explorer hat", finds: 25 },
    ...more("safari", "Safari hat", ["olive", "black"]),
    ...more("wrap", "Head wrap", ["violet", "sunset"]),
  ],
  eyes: [
    { id: "none", name: "None" },
    { id: "round", name: "Round glasses", style: "round", swatch: CLOTH.gold[1] },
    { id: "shades", name: "Shades", style: "shades", swatch: CLOTH.black[1] },
    { id: "aviator", name: "Aviators", style: "aviator", swatch: CLOTH.brown[1] },
    ...item("goggles", "Goggles", ["yellow", "orange", "blue"]),
    ...more("round", "Round glasses", ["silver", "black"]),
    ...more("aviator", "Aviators", ["blue", "green", "rose"]),
    ...more("shades", "Shades", ["blue", "rose"]),
  ],
  gear: [
    { id: "none", name: "None" },
    { id: "binoculars", name: "Binoculars" },
    { id: "compass", name: "Compass" },
    { id: "pouch", name: "Map pouch" },
    ...item("backpack", "Backpack", ["olive", "black", "orange", "navy"]),
    ...item("headphones", "Headphones", ["blue", "orange", "red"]),
    { id: "medallion", name: "G$ medallion", finds: 1 },
    { id: "goldbinos", name: "Gold binoculars", finds: 10 },
  ],
  color: [
    { id: "blue", name: "Blue", swatch: "#2727E2" },
    { id: "orange", name: "Orange", swatch: "#FF9825" },
    { id: "mint", name: "Mint", swatch: "#6FD9B8" },
    { id: "lilac", name: "Lilac", swatch: "#C9A7F5" },
    { id: "sand", name: "Sand", swatch: "#EFD9B4" },
    { id: "ink", name: "Ink", swatch: "#14163A" },
    { id: "coral", name: "Coral", swatch: "#F2705E" },
    { id: "forest", name: "Forest", swatch: "#2F7D57" },
    { id: "sky", name: "Sky", swatch: "#8CC8FF" },
    { id: "pink", name: "Pink", swatch: "#F6A6C4" },
    { id: "sun", name: "Sun", swatch: "#F5C542" },
    { id: "cream", name: "Cream", swatch: "#F4EEE2" },
  ],
  pattern: [
    { id: "none", name: "Plain" },
    { id: "map", name: "Map" },
    { id: "drops", name: "Drops" },
    { id: "dots", name: "Dots" },
    { id: "grid", name: "Grid" },
    { id: "waves", name: "Waves" },
    { id: "coins", name: "G$ coins" },
    { id: "rays", name: "Sun rays" },
    { id: "stripes", name: "Stripes" },
  ],
  details: [
    { id: "none", name: "None" },
    { id: "freckles", name: "Freckles" },
    { id: "blush", name: "Blush" },
    { id: "both", name: "Freckles and blush" },
  ],
};

/** The order of characters in an id. Append new slots (and options) at the end only. */
export const SLOT_ORDER: KitSlot[] = ["face", "tone", "hair", "beard", "top", "hat", "eyes", "gear", "color", "pattern", "hairColor", "expression", "beardColor", "details"];

/**
 * Draw order, bottom to top. Hair sits over clothes and gear (braids fall over
 * a jacket and a strap); glasses over hair; a hat over everything on the head.
 */
export const LAYER_ORDER: KitSlot[] = ["beard", "top", "gear", "hair", "eyes", "hat"];

export type KitLook = Record<KitSlot, string>;

export const KIT_PREFIX = "k1-";
// Looks saved before a slot was added are shorter: the missing slots read as
// their first option. So an id is any whole number of slots, up to today's.
const RE = /^k1-(?:[0-9a-z]{2})+$/;

export function kitId(look: KitLook): string {
  return KIT_PREFIX + SLOT_ORDER.map((s) => {
    const i = KIT[s].findIndex((o) => o.id === look[s]);
    return (i < 0 ? 0 : i).toString(36).padStart(2, "0");
  }).join("");
}

/** The look an id stands for, or null if it isn't a valid kit id. */
export function parseKitId(id?: string | null): KitLook | null {
  if (!id || !RE.test(id) || id.length > KIT_PREFIX.length + SLOT_ORDER.length * 2) return null;
  const chars = id.slice(KIT_PREFIX.length).padEnd(SLOT_ORDER.length * 2, "0");
  const look = {} as KitLook;
  for (let i = 0; i < SLOT_ORDER.length; i++) {
    const s = SLOT_ORDER[i];
    const opt = KIT[s][parseInt(chars.slice(i * 2, i * 2 + 2), 36)];
    if (!opt) return null;
    look[s] = opt.id;
  }
  return look;
}

export const DEFAULT_LOOK: KitLook = {
  face: "a", tone: "t3", hair: "none", beard: "none", top: "tee-gd",
  hat: "none", eyes: "none", gear: "binoculars", color: "orange", pattern: "map", hairColor: "black", expression: "smile", beardColor: "black", details: "none",
};

/** Faces drawn with every expression so far. Others keep their smile. */
export const EXPRESSIVE_FACES = new Set(["a"]);

const ROOT = "/avatars/kit";
const dir = (px: number) => (px <= 64 ? `${ROOT}/sm` : px > 600 ? `${ROOT}/lg` : ROOT);

/**
 * Every image in a look, bottom to top, for drawing at `px` CSS pixels.
 * The background colour is not an image: draw it as the circle's fill.
 */
export function kitLayers(look: KitLook, px = 512): string[] {
  const d = dir(px);
  const out: string[] = [];
  if (look.pattern !== "none") out.push(`${d}/bg/${look.pattern}.webp`);
  out.push(`${d}/base/${look.face}-${look.tone}.webp`);
  if (look.expression !== "smile" && EXPRESSIVE_FACES.has(look.face)) {
    out.push(`${d}/face/${look.expression}-${look.face}-${look.tone}.webp`);
  }
  if (look.details !== "none") out.push(`${d}/details/${look.details}.webp`);
  const tint = look.hairColor === "black" ? "" : `-${look.hairColor}`;
  for (const s of LAYER_ORDER) {
    const v = look[s];
    if (s === "hair") {
      // The body's own crop is black; any other colour repaints it too.
      if (tint) out.push(`${d}/hair/crop${tint}.webp`);
      if (v === "none") continue;
      // Tall hair is trimmed under a hat so it doesn't poke through the crown.
      const hat = look.hat !== "none" && TALL_HAIR.has(v) ? "-hat" : "";
      out.push(`${d}/hair/${v}${hat}${tint}.webp`);
      continue;
    }
    if (v === "none" || (s === "top" && v === "tee")) continue;   // the body already wears a white tee
    if (s === "beard") {
      out.push(`${d}/beard/${v}${look.beardColor === "black" ? "" : `-${look.beardColor}`}.webp`);
      continue;
    }
    out.push(`${d}/${s}/${v}.webp`);
  }
  return out;
}

/** Hairstyles that rise above the crown and get a trimmed version under a hat. */
export const TALL_HAIR = new Set(["afro", "bantu", "hightop", "puffs"]);

/** Options in a look that need more finds than `finds`, as [slot, option]. */
export function lockedIn(look: KitLook, finds: number): [KitSlot, KitOption][] {
  const out: [KitSlot, KitOption][] = [];
  for (const s of SLOT_ORDER) {
    const o = KIT[s].find((x) => x.id === look[s]);
    if (o?.finds && finds < o.finds) out.push([s, o]);
  }
  return out;
}

export function kitColor(look: KitLook): string {
  return KIT.color.find((c) => c.id === look.color)?.swatch ?? KIT.color[0].swatch!;
}

/** A random look from what's unlocked, for the shuffle button. `rand` is injectable for tests. */
export function randomLook(finds = 0, rand: () => number = Math.random): KitLook {
  const look = {} as KitLook;
  for (const s of SLOT_ORDER) {
    const open = KIT[s].filter((o) => !o.finds || finds >= o.finds);
    look[s] = open[Math.floor(rand() * open.length)].id;
  }
  // Keep shuffles wearable: goggles under a hat read as a clash, and a beard
  // matches the hair.
  if (look.eyes === "goggles" && look.hat !== "none") look.eyes = "none";
  look.beardColor = look.hairColor;
  return look;
}

export const isKitId = (id?: string | null): boolean => parseKitId(id) !== null;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const EXPLORER_TONE: Record<string, string> = { t1: "t1", t2: "t2", t3: "t3", t4: "t4" };
const EXPLORER_BG: Record<string, string> = { b1: "blue", b2: "orange", b3: "mint", b4: "lilac" };

/**
 * Where the studio starts for this person: their saved look, or one made from
 * their explorer (same skin tone and background) with a few things picked
 * from their address, so everyone opens on someone who already looks like them.
 */
export function startingLook(preset: string | null | undefined, address: string, explorer?: { tone: string; background: string }): KitLook {
  const saved = parseKitId(preset);
  if (saved) return saved;
  const h = hash((address || "").toLowerCase());
  const pick = (s: KitSlot, salt: number, from = KIT[s].filter((o) => !o.finds)) => from[(h >>> salt) % from.length].id;
  return {
    ...DEFAULT_LOOK,
    face: pick("face", 0),
    tone: (explorer && EXPLORER_TONE[explorer.tone]) || pick("tone", 3),
    hair: pick("hair", 7),
    top: pick("top", 11),
    gear: pick("gear", 15),
    color: (explorer && EXPLORER_BG[explorer.background]) || pick("color", 19),
  };
}

/** Plain words for what a locked option needs, e.g. "Find 10 drops". */
export function unlockLabel(o: KitOption): string {
  return o.finds === 1 ? "Find your first drop" : `Find ${o.finds} drops`;
}

/**
 * The studio tile for an option: the item on its own (worn items, hair) or the
 * face (skin tone, expression), matched to the look's body, skin and hair
 * colour. null for "none" (the studio draws its own empty tile) and for slots
 * shown as swatches or backdrops.
 */
export function kitThumb(slot: KitSlot, id: string, look: KitLook): string | null {
  const t = `${ROOT}/thumbs`;
  const body = `${look.face}-${look.tone}`;
  switch (slot) {
    case "tone": return `${t}/tone/${look.face}-${id}.webp`;
    case "expression":
      return id === "smile" ? `${t}/tone/${body}.webp` : `${t}/expression/${id}-${body}.webp`;
    case "details":
      return id === "none" ? `${t}/tone/${body}.webp` : `${t}/details/${id}-${body}.webp`;
    case "hair": {
      const tint = look.hairColor === "black" ? "" : `-${look.hairColor}`;
      return `${t}/hair/${id === "none" ? "crop" : id}${tint}.webp`;
    }
    case "beard":
      return id === "none" ? null : `${t}/beard/${id}${look.beardColor === "black" ? "" : `-${look.beardColor}`}.webp`;
    case "top": case "hat": case "eyes": case "gear":
      return id === "none" ? null : `${t}/${slot}/${id}.webp`;
    default: return null;
  }
}

/** The studio's tab icons, drawn from the kit's own art. */
export const kitIcon = (tab: string) => `${ROOT}/icons/${tab}.webp`;

/** A backdrop pattern's image at a display size, or null for plain. */
export const kitPattern = (id: string, px: number) => (id === "none" ? null : `${dir(px)}/bg/${id}.webp`);
