// Builds the avatar kit layers in public/avatars/kit from the source art.
//
//   node scripts/avatar-kit-build.mjs [sourceDir]
//
// Source art (2048px transparent PNGs, kept out of git in
// gooddrops-brand-kit/avatar-kit/src) is one illustrated body plus one edit per
// item, each drawn on that same body. A layer is the pixels of an edit that
// differ from the body it was drawn on, so it lines up on every face and tone.
// The cut is cleaned (specks dropped, holes filled), pulled in by a pixel and
// feathered, which keeps the background of the edit from leaving a light rim.
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// The mark's paths, read from the one place they're defined.
const markSrc = fs.readFileSync(path.join(here, "../src/lib/brandMark.ts"), "utf8");
const markPath = (name) => new RegExp(`${name}\\s*=\\s*"([^"]+)"`).exec(markSrc)[1];
const MARK_G_TOP = markPath("MARK_G_TOP"), MARK_G_BOTTOM = markPath("MARK_G_BOTTOM"), MARK_DROP = markPath("MARK_DROP");
const SRC = path.resolve(process.argv[2] ?? path.join(here, "../../gooddrops-brand-kit/avatar-kit/src"));
const OUT = path.join(here, "../public/avatars/kit");
const N = 1024;              // working size
const SIZES = [[1024, "lg/"], [512, ""], [128, "sm/"]];   // lg: share images only

const cache = new Map();
async function raw(name) {
  if (!cache.has(name)) {
    const file = path.join(SRC, `${name}.png`);
    cache.set(name, await sharp(file).resize(N, N).ensureAlpha().raw().toBuffer());
  }
  return cache.get(name);
}

// ── mask helpers (1 byte per pixel, 0 or 255) ───────────────────────────────
function morph(m, grow) {
  const o = Buffer.alloc(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = grow ? 0 : 255;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      const s = yy < 0 || yy >= N || xx < 0 || xx >= N ? 0 : m[yy * N + xx];
      v = grow ? Math.max(v, s) : Math.min(v, s);
    }
    o[y * N + x] = v;
  }
  return o;
}
const dilate = (m, n = 1) => { for (let i = 0; i < n; i++) m = morph(m, true); return m; };
const erode = (m, n = 1) => { for (let i = 0; i < n; i++) m = morph(m, false); return m; };

/** Drop connected specks smaller than `min` pixels (noise from re-rendering). */
function despeck(m, min) {
  const seen = new Uint8Array(N * N), out = Buffer.from(m), stack = [];
  for (let p = 0; p < N * N; p++) {
    if (!m[p] || seen[p]) continue;
    const comp = []; stack.push(p); seen[p] = 1;
    while (stack.length) {
      const q = stack.pop(); comp.push(q);
      const x = q % N, y = (q / N) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
        const r = yy * N + xx;
        if (m[r] && !seen[r]) { seen[r] = 1; stack.push(r); }
      }
    }
    if (comp.length < min) for (const q of comp) out[q] = 0;
  }
  return out;
}

/**
 * The layer: pixels of `item` that differ from `ref`, limited to `box`
 * ([x0,y0,x1,y1] as fractions), cleaned and feathered.
 */
async function cut(item, ref, { box = [0, 0, 1, 1], threshold = 22, shrink = 1, dark = 0, hole = null, features = null, noWhite = false, cover = false, clearLens = false } = {}) {
  const a = await raw(item), b = await raw(ref);
  let m = Buffer.alloc(N * N);
  const diff = Buffer.alloc(N * N);
  const [x0, y0, x1, y1] = box.map((f) => Math.round(f * N));
  const [hx0, hy0, hx1, hy1] = (hole ?? [0, 0, 0, 0]).map((f) => Math.round(f * N));
  const [fx0, fy0, fx1, fy1] = (features ?? [0, 0, 0, 0]).map((f) => Math.round(f * N));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (x >= hx0 && x < hx1 && y >= hy0 && y < hy1) continue;
    const p = y * N + x, i = p * 4;
    // Keep off the face's own features (dark on the body: brows, eyes, mouth),
    // so they show through; strands over plain skin stay.
    if (features && x >= fx0 && x < fx1 && y >= fy0 && y < fy1 && Math.max(b[i], b[i + 1], b[i + 2]) < 100) continue;
    const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) * 1.5) / 3;
    if (a[i + 3] <= 8 || d <= threshold) continue;
    // Clear lenses: the skin seen through them belongs to the body, not the glasses.
    if (clearLens && d < 70 && a[i] > 90 && a[i + 1] / a[i] > 0.45 && a[i + 1] / a[i] < 0.72 && a[i + 2] / a[i] < 0.6) continue;
    // Gear worn over the white tee: leave out tee pixels caught at its edge.
    if (noWhite && Math.min(a[i], a[i + 1], a[i + 2]) > 175 && Math.max(a[i], a[i + 1], a[i + 2]) - Math.min(a[i], a[i + 1], a[i + 2]) < 30) continue;
    diff[p] = 255;
    // Hair: only the dark strands, never the skin an edit may have retouched.
    if (!dark || Math.max(a[i], a[i + 1], a[i + 2]) < dark) m[p] = 255;
  }
  m = despeck(m, 60);
  m = erode(dilate(m, 2), 2);         // fill pinholes inside the item
  if (dark) {                          // win back the soft edge of each strand
    m = dilate(m, 1);
    for (let p = 0; p < N * N; p++) if (!diff[p]) m[p] = 0;
  }
  m = erode(m, shrink);               // pull the edge in: no rim of the old body
  const soft = await sharp(m, { raw: { width: N, height: N, channels: 1 } }).blur(0.9).extractChannel(0).raw().toBuffer();
  const out = Buffer.from(a);
  for (let p = 0; p < N * N; p++) out[p * 4 + 3] = Math.round(a[p * 4 + 3] * (soft[p] / 255));
  // A top narrower than the body: carry its edge colour out over the body, so
  // no sliver of the white tee shows beside a sleeve.
  if (cover) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = y * N + x;
      if (b[p * 4 + 3] < 100 || a[p * 4 + 3] >= 100) continue;   // only where the top left the body bare
      for (let r = 1; r <= 12; r++) {
        const q = [p - r, p + r].find((q) => q >= y * N && q < (y + 1) * N && out[q * 4 + 3] > 230 && a[q * 4 + 3] > 230);
        if (q === undefined) continue;
        for (let c = 0; c < 3; c++) out[p * 4 + c] = out[q * 4 + c];
        out[p * 4 + 3] = b[p * 4 + 3];
        break;
      }
    }
  }
  return out;
}

/** Remove a layer's pixels above `yFrac`, feathered over a few pixels (hair under a hat). */
function trimAbove(buf, yFrac, feather = 16) {
  const out = Buffer.from(buf), yl = yFrac * N;
  for (let y = 0; y < N; y++) {
    const k = Math.max(0, Math.min(1, (y - yl) / feather));
    if (k >= 1) continue;
    for (let x = 0; x < N; x++) out[(y * N + x) * 4 + 3] = Math.round(out[(y * N + x) * 4 + 3] * k);
  }
  return out;
}

/** The white tee of `ref`, recoloured: keeps the shading, swaps the colour. */
async function tee(ref, rgb) {
  const a = await raw(ref);
  let m = Buffer.alloc(N * N);
  for (let y = Math.round(N * 0.55); y < N; y++) for (let x = 0; x < N; x++) {
    const p = y * N + x, i = p * 4;
    const r = a[i], g = a[i + 1], bl = a[i + 2];
    const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
    if (a[i + 3] > 8 && mx > 150 && mx - mn < 28) m[p] = 255;
  }
  m = despeck(m, 400);
  m = erode(dilate(m, 2), 2);
  const soft = await sharp(m, { raw: { width: N, height: N, channels: 1 } }).blur(0.7).extractChannel(0).raw().toBuffer();
  const out = Buffer.alloc(N * N * 4);
  for (let p = 0; p < N * N; p++) {
    if (!soft[p]) continue;
    const i = p * 4, shade = Math.min(1, ((a[i] + a[i + 1] + a[i + 2]) / 3) / 246);
    out[i] = Math.round(rgb[0] * shade); out[i + 1] = Math.round(rgb[1] * shade); out[i + 2] = Math.round(rgb[2] * shade);
    out[i + 3] = Math.round(a[i + 3] * (soft[p] / 255));
  }
  return out;
}

/** Rotate the hue of a layer (one drawing, another colourway). */
async function hue(buf, deg) {
  const rgb = await sharp(buf, { raw: { width: N, height: N, channels: 4 } }).removeAlpha().modulate({ hue: deg }).raw().toBuffer();
  const out = Buffer.from(buf);
  for (let p = 0; p < N * N; p++) { out[p * 4] = rgb[p * 3]; out[p * 4 + 1] = rgb[p * 3 + 1]; out[p * 4 + 2] = rgb[p * 3 + 2]; }
  return out;
}

/** The body's short crop: dark pixels on top of the head, sideburns included, brows not. */
async function cropLayer() {
  const a = await raw(BODY);
  let m = Buffer.alloc(N * N);
  for (let y = 0; y < Math.round(N * 0.4); y++) for (let x = Math.round(N * 0.26); x < Math.round(N * 0.74); x++) {
    // Brows and eyes are in the middle band; sideburns run down beside them.
    const inFace = y > N * 0.285 && x > N * 0.405 && x < N * 0.595;
    const inBrows = inFace;
    const p = y * N + x, i = p * 4;
    if (!inBrows && a[i + 3] > 8 && Math.max(a[i], a[i + 1], a[i + 2]) < 105) m[p] = 255;
  }
  m = despeck(m, 200);
  m = dilate(m, 1);
  const soft = await sharp(m, { raw: { width: N, height: N, channels: 1 } }).blur(0.8).extractChannel(0).raw().toBuffer();
  const out = Buffer.from(a);
  for (let p = 0; p < N * N; p++) out[p * 4 + 3] = Math.round(a[p * 4 + 3] * (soft[p] / 255));
  return out;
}

const rawImg = (buf) => sharp(buf, { raw: { width: N, height: N, channels: 4 } });

async function write(rel, input) {
  for (const [px, sub] of SIZES) {
    const file = path.join(OUT, sub, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const img = Buffer.isBuffer(input) && input.length === N * N * 4 ? rawImg(input) : sharp(input);
    await img.clone().resize(px, px, { kernel: "mitchell" }).webp({ quality: px > 512 ? 82 : px > 128 ? 86 : 82, alphaQuality: 90, effort: 6 }).toFile(file);
  }
}

// ── patterns: white line art at low opacity, drawn over the colour ──────────
function patternSvg(kind) {
  const S = 512, ink = "rgba(255,255,255,0.16)";
  let body = "";
  if (kind === "map") {
    // Contour lines around two hills, like a hiking map.
    const hill = (cx, cy, rings, base, seed) => {
      let s = "";
      for (let r = 0; r < rings; r++) {
        const pts = [];
        for (let k = 0; k <= 72; k++) {
          const t = (k / 72) * Math.PI * 2;
          const wob = 1 + 0.10 * Math.sin(3 * t + seed) + 0.06 * Math.sin(5 * t + seed * 2);
          const rad = (base + r * 26) * wob;
          pts.push(`${(cx + Math.cos(t) * rad).toFixed(1)},${(cy + Math.sin(t) * rad * 0.82).toFixed(1)}`);
        }
        s += `<polyline points="${pts.join(" ")}" fill="none" stroke="${ink}" stroke-width="3"/>`;
      }
      return s;
    };
    body = hill(118, 120, 7, 22, 0.7) + hill(420, 400, 8, 18, 2.1);
  } else if (kind === "drops") {
    const spots = [[70, 70], [250, 40], [440, 90], [130, 230], [400, 250], [60, 400], [250, 430], [460, 460], [330, 150]];
    body = spots.map(([x, y], i) =>
      `<g transform="translate(${x} ${y}) rotate(${(i * 47) % 360}) scale(0.11) translate(-256 -256)">` +
      `<path d="${MARK_G_TOP}" fill="${ink}"/><path d="${MARK_G_BOTTOM}" fill="${ink}"/><path d="${MARK_DROP}" fill="${ink}"/></g>`).join("");
  } else if (kind === "grid") {
    // A map grid with a few route dashes.
    for (let v = 64; v < S; v += 64) body += `<line x1="${v}" y1="0" x2="${v}" y2="${S}" stroke="${ink}" stroke-width="2"/><line x1="0" y1="${v}" x2="${S}" y2="${v}" stroke="${ink}" stroke-width="2"/>`;
    body += `<path d="M40 420 C 140 360, 180 300, 260 300 S 400 220, 470 90" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="5" stroke-dasharray="14 12" stroke-linecap="round"/>`;
  } else if (kind === "waves") {
    for (let y = 24; y < S + 40; y += 40) {
      let d = `M -20 ${y}`;
      for (let x = -20; x < S + 40; x += 40) d += ` q 20 -14 40 0`;
      body += `<path d="${d}" fill="none" stroke="${ink}" stroke-width="3"/>`;
    }
  } else if (kind === "coins") {
    // G$ coins: rings with the mark, scattered like a find.
    const spots = [[80, 90, 30], [300, 60, 22], [450, 170, 34], [170, 260, 24], [380, 330, 28], [70, 430, 26], [260, 460, 32], [470, 470, 20]];
    body = spots.map(([x, y, r]) =>
      `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${ink}" stroke-width="4"/>` +
      `<g transform="translate(${x} ${y}) scale(${(r * 1.1) / 512}) translate(-256 -256)"><path d="${MARK_G_TOP}" fill="${ink}"/><path d="${MARK_G_BOTTOM}" fill="${ink}"/></g>`).join("");
  } else if (kind === "rays") {
    // Sun rays from behind the head.
    for (let k = 0; k < 18; k++) {
      const a0 = (k / 18) * Math.PI * 2, a1 = a0 + Math.PI / 36;
      const p = (a) => `${(256 + Math.cos(a) * 520).toFixed(1)},${(200 + Math.sin(a) * 520).toFixed(1)}`;
      body += `<polygon points="256,200 ${p(a0)} ${p(a1)}" fill="${ink}"/>`;
    }
  } else if (kind === "stripes") {
    for (let x = -S; x < S * 2; x += 48) body += `<line x1="${x}" y1="0" x2="${x + S}" y2="${S}" stroke="${ink}" stroke-width="12"/>`;
  } else if (kind === "dots") {
    for (let y = 16; y < S; y += 32) for (let x = 16 + ((y / 32) % 2) * 16; x < S; x += 32) body += `<circle cx="${x}" cy="${y}" r="3.2" fill="${ink}"/>`;
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${body}</svg>`);
}

// The GoodDrops mark in white, for the GoodDrops tee.
const markSvg = (px) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 512 512">` +
  `<path d="${MARK_G_TOP}" fill="#fff"/><path d="${MARK_G_BOTTOM}" fill="#fff"/><path d="${MARK_DROP}" fill="#FF9825"/></svg>`);

// ── the kit ─────────────────────────────────────────────────────────────────
const BODY = "base-clean";     // clean-shaven face, short crop, white tee
const ORIG = "base-goatee";    // the first body, which most clothes were drawn on

const BASES = {
  "a-t0": "a-t0", "a-t1": "a-t1", "a-t2": "a-t2", "a-t3": BODY, "a-t4": "a-t4",
  "b-t0": "b-t0", "b-t1": "b-t1", "b-t2": "b-t2", "b-t3": "face-b", "b-t4": "b-t4",
};
// Where each kind of layer may be (fractions of the frame), so a tiny
// re-render difference elsewhere can't sneak into it.
const HEAD = [0.15, 0, 0.85, 0.66];
const CHIN = [0.3, 0.3, 0.7, 0.62];
const BODYBOX = [0, 0.5, 1, 1];
const HAIR_BOX = [0, 0, 1, 1];
// Hair keeps its strands only, and never covers the face's features.
const HAIR = { box: HAIR_BOX, dark: 105, shrink: 0, features: [0.398, 0.305, 0.602, 0.62] };   // brows to mouth only, never the hairline
const HAT_LINE = 0.29;         // under a hat, hair shows only below the brim

const LAYERS = {
  "beard/goatee": [ORIG, BODY, { box: CHIN }],
  "beard/full": ["beard-full", BODY, { box: CHIN }],
  "top/vest": ["top-vest", ORIG, { box: BODYBOX, shrink: 0, cover: true }],
  "top/bomber": ["top-bomber", ORIG, { box: BODYBOX, shrink: 0, cover: true }],
  "top/hoodie": ["top-hoodie", ORIG, { box: [0, 0.45, 1, 1], shrink: 0, cover: true }],
  "top/kaftan": ["top-kaftan", ORIG, { box: BODYBOX, shrink: 0, cover: true }],
  "top/denim": ["top-denim", ORIG, { box: BODYBOX, shrink: 0, cover: true }],
  "top/windbreaker": ["top-windbreaker", ORIG, { box: [0, 0.48, 1, 1], shrink: 0, cover: true }],
  "top/puffer": ["top-puffer", ORIG, { box: [0, 0.48, 1, 1], shrink: 0, cover: true }],
  "hat/bucket": ["hat-bucket", ORIG, { box: HEAD, shrink: 0 }],
  "hat/safari": ["hat-safari", ORIG, { box: HEAD, shrink: 0 }],
  "hat/cap": ["hat-cap", ORIG, { box: HEAD, shrink: 0 }],
  "hat/wrap": ["hat-wrap", ORIG, { box: HEAD, shrink: 0 }],
  "eyes/round": ["eye-round", ORIG, { box: HEAD, clearLens: true }],   // clear lenses: keep the rims, not the skin behind
  "eyes/shades": ["eye-shades", ORIG, { box: HEAD }],
  "eyes/aviator": ["eye-aviator", ORIG, { box: HEAD }],
  "eyes/goggles": ["eye-goggles", ORIG, { box: HEAD }],
  "gear/binoculars": ["gear-binoculars", ORIG, { box: BODYBOX, noWhite: true }],
  "gear/compass": ["gear-compass", ORIG, { box: BODYBOX, noWhite: true }],
  "gear/pouch": ["gear-pouch", ORIG, { box: BODYBOX, noWhite: true }],
  "gear/backpack": ["gear-backpack", ORIG, { box: BODYBOX, noWhite: true }],
  "gear/headphones": ["gear-headphones", ORIG, { box: [0, 0.45, 1, 1] }],
  "hair/braids": ["hair-braids", BODY, HAIR],
  "hair/locs": ["hair-locs", BODY, HAIR],
  "hair/afro": ["hair-afro", BODY, HAIR],
  "hair/bantu": ["hair-bantu", BODY, HAIR],
  "hair/hightop": ["hair-hightop", BODY, HAIR],
  "hair/puffs": ["hair-puffs", BODY, HAIR],
  "hair/sidepart": ["hair-sidepart", BODY, HAIR],
  "hair/long": ["hair-long", BODY, HAIR],
  "hair/wavy": ["hair-wavy", BODY, HAIR],
};
const TALL = ["afro", "bantu", "hightop", "puffs"];

const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);
const has = (n) => fs.existsSync(path.join(SRC, `${n}.png`));

for (const [k, src] of Object.entries(BASES)) {
  if (!want(`base/${k}`)) continue;
  if (!has(src)) { console.warn("missing", src); continue; }
  await write(`base/${k}.webp`, path.join(SRC, `${src}.png`));
}
const built = {};
for (const [k, [item, ref, opts]] of Object.entries(LAYERS)) {
  if (!want(k)) continue;
  if (!has(item)) { console.warn("missing", item); continue; }
  built[k] = await cut(item, ref, opts);
  await write(`${k}.webp`, built[k]);
}
// Hair colours: the strands keep their light and shade, mapped onto a new ramp.
const HAIR_COLORS = {
  brown: [[46, 26, 14], [140, 92, 56]],
  blonde: [[128, 92, 44], [246, 214, 146]],
  auburn: [[78, 24, 12], [190, 88, 46]],
  silver: [[92, 92, 98], [228, 228, 234]],
  // Dyed (Dec 2026 additions; ids are appended in lib/avatarKit, never reordered).
  platinum: [[150, 140, 120], [250, 244, 228]],
  pink: [[120, 30, 70], [250, 150, 200]],
  blue: [[20, 40, 110], [110, 170, 250]],
  purple: [[50, 20, 90], [180, 130, 240]],
  green: [[16, 70, 50], [110, 210, 150]],
};
function recolor(buf, [lo, hi]) {
  const out = Buffer.from(buf);
  for (let p = 0; p < N * N; p++) {
    const i = p * 4;
    if (!out[i + 3]) continue;
    const t = Math.pow(Math.min(1, (out[i] * 0.3 + out[i + 1] * 0.59 + out[i + 2] * 0.11) / 95), 0.8);
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(lo[c] + (hi[c] - lo[c]) * t);
  }
  return out;
}
// The body's own short crop as a layer, so it can take a colour too (and sit
// under a longer style, so no black shows at the hairline).
if (want("hair/crop")) built["hair/crop"] = await cropLayer();
// ── more beards, cut from the full beard ───────────────────────────────────
// Measured on the drawing: moustache at 43-47% down the frame, the mouth gap
// below it, chin and jaw at 52-59%.
function keepBox(buf, boxes) {
  const out = Buffer.from(buf);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = x / N, fy = y / N;
    if (!boxes.some(([x0, y0, x1, y1]) => fx >= x0 && fx < x1 && fy >= y0 && fy < y1)) out[(y * N + x) * 4 + 3] = 0;
  }
  return out;
}
if (built["beard/full"] && want("beard/")) {
  const full = built["beard/full"];
  const MOUSTACHE = [0.415, 0.425, 0.585, 0.478], CHIN = [0.43, 0.5, 0.57, 0.62];
  built["beard/moustache"] = keepBox(full, [MOUSTACHE]);
  built["beard/circle"] = keepBox(full, [MOUSTACHE, CHIN, [0.415, 0.46, 0.45, 0.56], [0.55, 0.46, 0.585, 0.56]]);
  // Stubble: the full beard as a light shadow.
  const stubble = Buffer.from(full);
  for (let p = 0; p < N * N; p++) stubble[p * 4 + 3] = Math.round(stubble[p * 4 + 3] * 0.34);
  built["beard/stubble"] = stubble;
  for (const k of ["beard/moustache", "beard/circle", "beard/stubble"]) await write(`${k}.webp`, built[k]);
  // Beard colours: the same ramps as hair.
  for (const k of ["beard/goatee", "beard/full", "beard/moustache", "beard/circle", "beard/stubble"]) {
    if (!built[k]) continue;
    for (const [c, r] of Object.entries(HAIR_COLORS)) await write(`${k}-${c}.webp`, recolor(built[k], r));
  }
}
const hairKeys = Object.keys(built).filter((k) => k.startsWith("hair/"));
for (const k of hairKeys) {
  const h = k.slice(5);
  const variants = { "": built[k], ...Object.fromEntries(Object.entries(HAIR_COLORS).map(([c, r]) => [`-${c}`, recolor(built[k], r)])) };
  for (const [suffix, buf] of Object.entries(variants)) {
    if (!(h === "crop" && suffix === "")) await write(`hair/${h}${suffix}.webp`, buf);
    if (TALL.includes(h)) await write(`hair/${h}-hat${suffix}.webp`, trimAbove(buf, HAT_LINE));
  }
}
if (want("hat/beanie") && has("hat-beanie")) {
  // Drawn in brand blue, which vanishes on the blue background: ship it orange.
  await write("hat/beanie.webp", ramp(await cut("hat-beanie", ORIG, { box: HEAD, shrink: 0 }), [[150, 62, 8], [236, 128, 22], [255, 196, 120]]));
}
if (want("top/tee")) {
  await write("top/tee-orange.webp", await tee(BODY, [255, 152, 37]));
  await write("top/tee-black.webp", await tee(BODY, [38, 40, 52]));
  // GoodDrops tees: the mark on the chest, on brand blue and on black.
  for (const [file, rgb] of [["tee-gd", [39, 39, 226]], ["tee-gd-black", [38, 40, 52]]]) {
    const t = await tee(BODY, rgb);
    const mark = await sharp(markSvg(110)).ensureAlpha().raw().toBuffer();
    const mx = Math.round(N * 0.5 - 55), my = Math.round(N * 0.80);
    for (let y = 0; y < 110; y++) for (let x = 0; x < 110; x++) {
      const s0 = (y * 110 + x) * 4, d = ((my + y) * N + mx + x) * 4, al = mark[s0 + 3] / 255;
      if (!al || !t[d + 3]) continue;
      for (let c = 0; c < 3; c++) t[d + c] = Math.round(t[d + c] * (1 - al) + mark[s0 + c] * al);
    }
    await write(`top/${file}.webp`, t);
  }
}
// ── earned items: made from existing art, unlocked by finding drops ────────
/** Map a layer's light and shade onto a gold ramp (stretched to its own range). */
function goldify(buf) { return ramp(buf, [[96, 58, 8], [214, 156, 40], [255, 232, 150]]); }
/** Map a layer's light and shade onto a three-stop colour ramp, stretched to its own range. */
function ramp(buf, stops) {
  const ls = [];
  for (let p = 0; p < N * N; p++) if (buf[p * 4 + 3] > 128) ls.push(buf[p * 4] * 0.3 + buf[p * 4 + 1] * 0.59 + buf[p * 4 + 2] * 0.11);
  ls.sort((x, y) => x - y);
  const lo = ls[Math.floor(ls.length * 0.03)] ?? 0, hi = ls[Math.floor(ls.length * 0.97)] ?? 255;
  const out = Buffer.from(buf);
  for (let p = 0; p < N * N; p++) {
    const i = p * 4;
    if (!out[i + 3]) continue;
    const t = Math.max(0, Math.min(1, ((out[i] * 0.3 + out[i + 1] * 0.59 + out[i + 2] * 0.11) - lo) / Math.max(1, hi - lo)));
    const [a, b, k] = t < 0.6 ? [stops[0], stops[1], t / 0.6] : [stops[1], stops[2], (t - 0.6) / 0.4];
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(a[c] + (b[c] - a[c]) * k);
  }
  return out;
}
if (built["gear/binoculars"] && want("gear/goldbinos")) await write("gear/goldbinos.webp", goldify(built["gear/binoculars"]));
if (built["hat/safari"] && want("hat/goldsafari")) await write("hat/goldsafari.webp", goldify(built["hat/safari"]));
if (built["gear/compass"] && want("gear/medallion")) {
  // The compass pendant with the G$ token set into its face.
  const m = Buffer.from(built["gear/compass"]);
  let x0 = N, x1 = 0, y0 = N, y1 = 0;
  for (let y = Math.round(N * 0.86); y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    // brass: warm, fairly light
    if (m[i + 3] > 200 && m[i] > 120 && m[i] > m[i + 2] + 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  const d = Math.round(Math.min(x1 - x0, y1 - y0) * 0.78);
  const cx = Math.round((x0 + x1) / 2), cy = Math.round((y0 + y1) / 2);
  const token = await sharp(path.join(here, "../public/gdollartoken-logo.svg")).resize(d, d).ensureAlpha().raw().toBuffer();
  for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) {
    const s = (y * d + x) * 4, t = ((cy - (d >> 1) + y) * N + cx - (d >> 1) + x) * 4, al = token[s + 3] / 255;
    if (!al) continue;
    for (let c = 0; c < 3; c++) m[t + c] = Math.round(m[t + c] * (1 - al) + token[s + c] * al);
    m[t + 3] = Math.max(m[t + 3], token[s + 3]);
  }
  console.log("medallion disc", { x0, x1, y0, y1, d });
  await write("gear/medallion.webp", m);
}
// ── expressions: the eyes, brows and mouth, repainted for every skin tone ───
// Drawn on face one in the brown tone. Skin inside the layer is mapped to each
// tone with a per-channel straight-line fit learned from the bodies themselves
// (brown body pixel -> same pixel in that tone), so the patch matches exactly.
const isSkin = (r, g, b) => r > 95 && g / r > 0.48 && g / r < 0.8 && b / r < 0.62;
async function toneFit(target) {
  const a = await raw(BODY), b = await raw(target);
  const sums = [0, 1, 2].map(() => ({ n: 0, sx: 0, sy: 0, sxx: 0, sxy: 0 }));
  for (let y = Math.round(N * 0.2); y < Math.round(N * 0.62); y++) for (let x = Math.round(N * 0.3); x < Math.round(N * 0.7); x++) {
    const i = (y * N + x) * 4;
    if (a[i + 3] < 250 || b[i + 3] < 250 || !isSkin(a[i], a[i + 1], a[i + 2])) continue;
    for (let c = 0; c < 3; c++) { const q = sums[c]; q.n++; q.sx += a[i + c]; q.sy += b[i + c]; q.sxx += a[i + c] ** 2; q.sxy += a[i + c] * b[i + c]; }
  }
  return sums.map((q) => { const k = (q.n * q.sxy - q.sx * q.sy) / (q.n * q.sxx - q.sx ** 2); return [k, (q.sy - k * q.sx) / q.n]; });
}
const EXPR_BOX = [0.355, 0.27, 0.645, 0.58];   // where to look for changes; the oval below shapes the patch
for (const e of ["wink", "wow"]) {
  if (!want(`face/${e}`) || !has(`face-${e}`)) continue;
  // Generous cut: every changed feature, grown a little, so none of the
  // body's own eyes or mouth peek out from under it.
  const a = await raw(`face-${e}`), b = await raw(BODY);
  let m = Buffer.alloc(N * N);
  const [x0, y0, x1, y1] = EXPR_BOX.map((f) => Math.round(f * N));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = y * N + x, i = p * 4;
    const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
    if (d > 18) m[p] = 255;
  }
  m = despeck(m, 40);
  m = dilate(m, 6);
  // Keep the patch to an oval around the eyes and mouth, feathered at its
  // edge: a hard box reached the hairline and showed as a block over hair.
  // It rises less above the eyes than it drops below them (brows sit close
  // under the hairline). Dark in both drawings (hair, pupils) is left to the
  // body, which already shows it.
  const [cx, cy, rx, up, down, feather] = [0.5, 0.405, 0.135, 0.105, 0.15, 0.03];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const p = y * N + x, i = p * 4;
    if (!m[p]) continue;
    const fx = (x / N - cx) / rx, fy = (y / N - cy) / (y / N < cy ? up : down);
    const r = Math.sqrt(fx * fx + fy * fy);
    const inside = r <= 1 ? 1 : Math.max(0, 1 - (r - 1) / (feather / rx));
    const bothDark = Math.max(a[i], a[i + 1], a[i + 2]) < 70 && Math.max(b[i], b[i + 1], b[i + 2]) < 70;
    m[p] = bothDark ? 0 : Math.round(255 * inside);
  }
  const soft = await sharp(m, { raw: { width: N, height: N, channels: 1 } }).blur(2.2).extractChannel(0).raw().toBuffer();
  for (const tone of ["t0", "t1", "t2", "t3", "t4"]) {
    const fit = tone === "t3" ? null : await toneFit(BASES[`a-${tone}`]);
    const out = Buffer.alloc(N * N * 4);
    for (let p = 0; p < N * N; p++) {
      if (!soft[p]) continue;
      const i = p * 4;
      for (let c = 0; c < 3; c++) out[i + c] = a[i + c];
      if (fit && isSkin(a[i], a[i + 1], a[i + 2])) for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, Math.round(fit[c][0] * a[i + c] + fit[c][1])));
      out[i + 3] = Math.round(a[i + 3] * (soft[p] / 255));
    }
    await write(`face/${e}-a-${tone}.webp`, out);
  }
}
// ── face details: freckles and blush, painted on the cheeks ───────────────
// Cheek centres measured on the bodies (both share the head's geometry).
const CHEEKS = [[0.405, 0.435], [0.595, 0.435]];
function detailsSvg(kind) {
  const S = 1024;
  let body = "";
  if (kind === "blush" || kind === "both") {
    body += `<defs><radialGradient id="b"><stop offset="0" stop-color="#F06A7A" stop-opacity="0.42"/><stop offset="1" stop-color="#F06A7A" stop-opacity="0"/></radialGradient></defs>`;
    for (const [cx, cy] of CHEEKS) body += `<ellipse cx="${cx * S}" cy="${cy * S + 6}" rx="44" ry="26" fill="url(#b)"/>`;
  }
  if (kind === "freckles" || kind === "both") {
    // A fixed scatter (same for everyone), a little denser near the nose.
    const dots = [[-28, -10, 3.4], [-10, -16, 3], [8, -6, 3.6], [-20, 6, 3], [2, 10, 2.8], [20, 2, 3.2], [-36, 8, 2.6], [30, -14, 2.6], [14, 18, 2.4]];
    for (const [cx, cy] of CHEEKS) {
      const towardNose = cx < 0.5 ? 1 : -1;
      for (const [dx, dy, r] of dots) body += `<circle cx="${cx * S + dx * towardNose + towardNose * 6}" cy="${cy * S + dy - 4}" r="${r}" fill="#7A3F22" fill-opacity="0.62"/>`;
    }
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${body}</svg>`);
}
if (want("details")) for (const d of ["freckles", "blush", "both"]) await write(`details/${d}.webp`, detailsSvg(d));

// ── colourways: one drawing, many colours ──────────────────────────────────
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
/** Shadow, base and highlight for a cloth colour. */
function stopsFor(h) {
  const c = hex(h), lum = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  if (lum < 60) return [[12, 12, 16], c, [118, 120, 132]];
  return [mix(c, [0, 0, 0], 0.62), c, mix(c, [255, 255, 255], 0.5)];
}
/** Move saturated pixels to a new hue, keeping their light and shade (white embroidery stays white). */
function hueTo(buf, deg, satBoost = 1) {
  const out = Buffer.from(buf);
  for (let p = 0; p < N * N; p++) {
    const i = p * 4;
    if (!out[i + 3]) continue;
    const r = out[i] / 255, g = out[i + 1] / 255, b = out[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (d < 0.08) continue;
    let sat = d / (1 - Math.abs(2 * l - 1));
    if (sat < 0.18) continue;
    sat = Math.min(1, sat * satBoost);
    const C = (1 - Math.abs(2 * l - 1)) * sat, H = (((deg % 360) + 360) % 360) / 60;
    const X = C * (1 - Math.abs((H % 2) - 1)), m0 = l - C / 2;
    const [r1, g1, b1] = H < 1 ? [C, X, 0] : H < 2 ? [X, C, 0] : H < 3 ? [0, C, X] : H < 4 ? [0, X, C] : H < 5 ? [X, 0, C] : [C, 0, X];
    out[i] = Math.round((r1 + m0) * 255); out[i + 1] = Math.round((g1 + m0) * 255); out[i + 2] = Math.round((b1 + m0) * 255);
  }
  return out;
}
/** Turn every hue in a layer by `deg` (a print in a new colour story). */
function hueTurn(buf, deg) {
  const out = Buffer.from(buf);
  for (let p = 0; p < N * N; p++) {
    const i = p * 4;
    if (!out[i + 3]) continue;
    const r = out[i] / 255, g = out[i + 1] / 255, b = out[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (d < 0.04) continue;
    const s0 = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = ((h * 60 + deg) % 360 + 360) % 360 / 60;
    const C = (1 - Math.abs(2 * l - 1)) * s0, X = C * (1 - Math.abs((h % 2) - 1)), m0 = l - C / 2;
    const [r1, g1, b1] = h < 1 ? [C, X, 0] : h < 2 ? [X, C, 0] : h < 3 ? [0, C, X] : h < 4 ? [0, X, C] : h < 5 ? [X, 0, C] : [C, 0, X];
    out[i] = Math.round((r1 + m0) * 255); out[i + 1] = Math.round((g1 + m0) * 255); out[i + 2] = Math.round((b1 + m0) * 255);
  }
  return out;
}
const LENS = { blue: "#3A7BE0", green: "#2FA36B", rose: "#E0607E" };
/** Colour the dark parts of a layer (lenses), keeping their light and shade. */
function tintDark(buf, rgb, maxLum = 120) {
  const out = Buffer.from(buf);
  for (let p = 0; p < N * N; p++) {
    const i = p * 4;
    if (!out[i + 3]) continue;
    const lum = out[i] * 0.3 + out[i + 1] * 0.59 + out[i + 2] * 0.11;
    if (lum >= maxLum) continue;
    const k = 0.35 + 0.65 * (lum / maxLum);
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(rgb[c] * k);
  }
  return out;
}
const CLOTH = {
  black: "#2A2C36", orange: "#FF9825", blue: "#2727E2", red: "#E0453A", green: "#2F8F5B", olive: "#6B7A3A",
  mint: "#6FD9B8", lilac: "#B38BEA", sand: "#D9C29A", navy: "#1F2A5A", maroon: "#7A2335", pink: "#F28BB0", yellow: "#F2C230",
  light: "#9DBEE2", silver: "#C8C9CF",
};
// [layer, colour, how]: "ramp" repaints a one-colour item; a number sets the hue of its colour (keeps white details).
const COLOURWAYS = [
  ["top/hoodie", ["black", "orange", "blue", "lilac", "red", "sand"], "ramp"],
  ["top/bomber", ["black", "olive", "red", "maroon"], "ramp"],
  ["top/vest", ["olive", "black", "sand", "navy"], "ramp"],
  ["top/puffer", ["orange", "blue", "red", "sand"], "ramp"],
  ["top/denim", ["black", "light"], "ramp"],
  ["hat/safari", ["olive", "black"], "ramp"],
  ["eyes/round", ["silver", "black"], "ramp"],
  ["top/kaftan", [["green", 150], ["maroon", 345], ["orange", 28]], "hue"],
  ["hat/bucket", ["black", "olive", "orange", "navy"], "ramp"],
  ["hat/cap", ["black", "orange", "red", "green"], "ramp"],
  ["hat/beanie", ["blue", "black", "red", "mint", "yellow"], "ramp"],
  ["eyes/goggles", [["orange", 28], ["blue", 232]], "hue"],
  ["gear/headphones", [["orange", 28], ["red", 4]], "hue"],
  ["gear/backpack", ["black", "orange", "navy"], "ramp"],
];
if (want("colourways")) {
  for (const [k, colours, how] of COLOURWAYS) {
    const src = k === "hat/beanie" ? await cut("hat-beanie", ORIG, { box: HEAD, shrink: 0 }) : built[k];
    if (!src) { console.warn("colourway source missing", k); continue; }
    for (const c of colours) {
      const [name, deg] = Array.isArray(c) ? c : [c];
      await write(`${k}-${name}.webp`, how === "ramp" ? ramp(src, stopsFor(CLOTH[name])) : hueTo(src, deg));
    }
  }
  if (built["hat/wrap"]) await write("hat/wrap-jade.webp", hueTurn(built["hat/wrap"], 150));
  if (built["hat/wrap"]) await write("hat/wrap-violet.webp", hueTurn(built["hat/wrap"], 230));
  if (built["hat/wrap"]) await write("hat/wrap-sunset.webp", hueTurn(built["hat/wrap"], 330));
  if (built["top/windbreaker"]) await write("top/windbreaker-teal.webp", hueTurn(built["top/windbreaker"], 150));
  if (built["top/windbreaker"]) await write("top/windbreaker-berry.webp", hueTurn(built["top/windbreaker"], 300));
  // Tinted lenses: only the dark glass takes the colour; frames stay.
  for (const [k, tints] of [["eyes/aviator", ["blue", "green", "rose"]], ["eyes/shades", ["blue", "rose"]]]) {
    if (!built[k]) continue;
    for (const t of tints) await write(`${k}-${t}.webp`, tintDark(built[k], hex(LENS[t])));
  }
  // Tees: the body's own tee, recoloured.
  for (const c of ["red", "green", "mint", "lilac", "yellow", "pink", "navy"]) await write(`top/tee-${c}.webp`, await tee(BODY, hex(CLOTH[c])));
}
// ── thumbnails: each option on its own, for the studio's tiles and tabs ───
// Tiles show the item alone (one small image, not a stack of layers); the
// avatar above shows it worn. A layer's cut can carry specks that are hidden
// on the body (skin by a lens, teeth inside a beard, hair under a brim), so a
// thumbnail drops anything that is really the body rather than the item.
const T = 512, TS = 160;
async function rawAt(file) { return sharp(file).resize(T, T).ensureAlpha().raw().toBuffer(); }
async function refAt(name) { return sharp(path.join(SRC, `${name}.png`)).resize(T, T).ensureAlpha().raw().toBuffer(); }
const skinLike = (r, g, b) => r > 80 && g / r > 0.45 && g / r < 0.74 && b / r < 0.62 && r - b > 40;
function clean(buf, ref, { dark = 0, nearRef = 0, noSkin = false, hairRef = false, noPale = false } = {}) {
  const out = Buffer.from(buf);
  for (let p = 0; p < T * T; p++) {
    const i = p * 4;
    if (!out[i + 3]) continue;
    const r = out[i], g = out[i + 1], b = out[i + 2];
    const d = (Math.abs(r - ref[i]) + Math.abs(g - ref[i + 1]) + Math.abs(b - ref[i + 2])) / 3;
    const hair = hairRef && Math.max(ref[i], ref[i + 1], ref[i + 2]) < 90 && Math.max(r, g, b) < 90;
    const pale = noPale && Math.min(r, g, b) > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
    if ((dark && Math.max(r, g, b) > dark) || (nearRef && d < nearRef) || (noSkin && skinLike(r, g, b)) || hair || pale) out[i + 3] = 0;
  }
  return despeckT(out, 14);
}
/** Clear connected specks smaller than `min` pixels from a T-sized layer's alpha. */
function despeckT(buf, min) {
  const seen = new Uint8Array(T * T), out = Buffer.from(buf), stack = [];
  for (let p = 0; p < T * T; p++) {
    if (buf[p * 4 + 3] < 40 || seen[p]) continue;
    const comp = []; stack.push(p); seen[p] = 1;
    while (stack.length) {
      const q = stack.pop(); comp.push(q);
      const x = q % T, y = (q / T) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= T || yy >= T) continue;
        const r = yy * T + xx;
        if (buf[r * 4 + 3] >= 40 && !seen[r]) { seen[r] = 1; stack.push(r); }
      }
    }
    if (comp.length < min) for (const q of comp) out[q * 4 + 3] = 0;
  }
  return out;
}
/** Give `buf` the alpha of `mask` (a colourway takes its plain item's clean outline). */
function withAlphaOf(buf, mask) {
  const out = Buffer.from(buf);
  for (let p = 0; p < T * T; p++) out[p * 4 + 3] = Math.min(out[p * 4 + 3], mask[p * 4 + 3]);
  return out;
}
/** Crop to what's drawn (inside `box`), pad, fit in a square of `size`, write. */
async function fitSquare(buf, file, size, box = [0, 0, 1, 1]) {
  const [x0, y0, x1, y1] = box.map((f) => Math.round(f * T));
  let l = T, t = T, r = 0, b = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (buf[(y * T + x) * 4 + 3] > 60) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  }
  if (r <= l) { console.warn("empty thumbnail", file); return; }
  const inner = Math.round(size * 0.86);
  const img = await sharp(buf, { raw: { width: T, height: T, channels: 4 } })
    .extract({ left: l, top: t, width: r - l + 1, height: b - t + 1 })
    .resize(inner, inner, { fit: "contain", kernel: "mitchell", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const full = path.join(OUT, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const off = Math.round((size - inner) / 2);
  await sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: img, left: off, top: off }]).webp({ quality: 88, alphaQuality: 95, effort: 6 }).toFile(full);
}
/** Crop a fixed frame (the same for every option in a slot) into a square of `size`. */
async function frame(buf, file, size, box) {
  const [x0, y0, x1, y1] = box.map((f) => Math.round(f * T));
  const side = Math.max(x1 - x0, y1 - y0);
  const left = Math.round((x0 + x1 - side) / 2), top = Math.round((y0 + y1 - side) / 2);
  // Cut the square by hand (out-of-frame stays transparent): sharp runs
  // extract/resize/extend in its own fixed order, not the order they're chained.
  const sq = Buffer.alloc(side * side * 4);
  for (let y = 0; y < side; y++) {
    const sy = top + y;
    if (sy < 0 || sy >= T) continue;
    for (let x = 0; x < side; x++) {
      const sx = left + x;
      if (sx < 0 || sx >= T) continue;
      buf.copy(sq, (y * side + x) * 4, (sy * T + sx) * 4, (sy * T + sx) * 4 + 4);
    }
  }
  const full = path.join(OUT, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  await sharp(sq, { raw: { width: side, height: side, channels: 4 } })
    .resize(size, size, { kernel: "mitchell" }).webp({ quality: 88, alphaQuality: 95, effort: 6 }).toFile(full);
}
/** Lay `top` over `under` (both T-sized RGBA). */
function over(under, top) {
  const out = Buffer.from(under);
  for (let p = 0; p < T * T; p++) {
    const i = p * 4, a = top[i + 3] / 255;
    if (!a) continue;
    const b = out[i + 3] / 255, oa = a + b * (1 - a);
    for (let c = 0; c < 3; c++) out[i + c] = Math.round((top[i + c] * a + out[i + c] * b * (1 - a)) / oa);
    out[i + 3] = Math.round(oa * 255);
  }
  return out;
}
if (want("thumbs")) {
  const refs = { body: await refAt(BODY), orig: await refAt(ORIG) };
  // A plain grey head (the body's own outline, no features) that hair, hats,
  // glasses and beards sit on in their tiles, like a mannequin in a shop.
  const mannequin = Buffer.alloc(T * T * 4);
  for (let y = 0; y < Math.round(T * 0.64); y++) for (let x = 0; x < T; x++) {
    const i = (y * T + x) * 4, a = refs.body[i + 3];
    if (!a) continue;
    const v = Math.round(234 - (y / T) * 26);
    mannequin[i] = v; mannequin[i + 1] = v; mannequin[i + 2] = v + 3;
    mannequin[i + 3] = Math.round(a * Math.min(1, (T * 0.64 - y) / 10));
  }
  // Every option in a slot is framed the same, so tiles line up.
  const FRAME = {
    hair: [0.17, 0.04, 0.83, 0.72], hat: [0.18, 0.0, 0.82, 0.6], eyes: [0.24, 0.06, 0.76, 0.64], beard: [0.24, 0.06, 0.76, 0.64],
  };
  // Rules are tuned on each item's own colour; colourways then reuse that
  // clean outline, so an orange or tan fabric is never mistaken for skin.
  const RULES = {
    top: { ref: "orig", opts: {} },
    hat: { ref: "orig", opts: { nearRef: 30, hairRef: true, noPale: true } },
    eyes: { ref: "orig", opts: { nearRef: 30, noSkin: true } },
    gear: { ref: "orig", opts: { nearRef: 30 } },
    beard: { ref: "body", opts: { dark: 120 } },
    hair: { ref: "body", opts: { dark: 110, noSkin: true, noPale: true } },
  };
  const crop = await sharp(await cropLayer(), { raw: { width: N, height: N, channels: 4 } }).resize(T, T).raw().toBuffer();
  const cleanCrop = clean(crop, refs.body, RULES.hair.opts);
  // Styles and hats were cut against the body, which wears a short crop, so
  // where they overlap it they have holes the crop fills in the app. Their
  // tiles get the crop underneath too, in the same colour.
  const HAIR_TINTS = Object.keys(HAIR_COLORS);
  const tintOf = (n) => HAIR_TINTS.find((c) => n.endsWith(`-${c}`)) ?? "";
  const cropUnder = new Map();
  const headWithCrop = async (tint) => {
    if (!cropUnder.has(tint)) {
      const c = tint ? withAlphaOf(await rawAt(path.join(OUT, `hair/crop-${tint}.webp`)), cleanCrop) : cleanCrop;
      cropUnder.set(tint, over(mannequin, c));
    }
    return cropUnder.get(tint);
  };
  // Items whose own drawing trips a rule: the head wrap's print has cream in
  // it, and the round glasses' rims are thin gold beside clear lenses.
  const OVERRIDE = { "hat/wrap": { nearRef: 30, hairRef: true }, "eyes/round": { nearRef: 20 } };
  for (const [slot, { ref, opts: slotOpts }] of Object.entries(RULES)) {
    const dir = path.join(OUT, slot);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".webp") && !/-hat(-|\.)/.test(f)).map((f) => f.slice(0, -5));
    const plain = new Set(files);
    if (slot === "hair") plain.add("crop");
    // The plain item a file is a colourway of (the longest name it extends).
    const baseOf = (n) => [...plain].filter((b) => n.startsWith(b + "-")).sort((x, y) => y.length - x.length)[0];
    const masks = new Map();
    const maskOf = async (b) => {
      const opts = OVERRIDE[`${slot}/${b}`] ?? slotOpts;
      if (!masks.has(b)) masks.set(b, clean(b === "crop" && slot === "hair" ? crop : await rawAt(path.join(dir, `${b}.webp`)), refs[ref], opts));
      return masks.get(b);
    };
    for (const n of files) {
      if (slot === "hair" && n.startsWith("crop-")) {
        await frame(await headWithCrop(tintOf(n)), `thumbs/hair/${n}.webp`, TS, FRAME.hair);
        continue;
      }
      const b = baseOf(n);
      const buf = b ? withAlphaOf(await rawAt(path.join(dir, `${n}.webp`)), await maskOf(b)) : await maskOf(n);
      const head = slot === "hair" ? await headWithCrop(tintOf(n)) : slot === "hat" ? await headWithCrop("") : mannequin;
      if (FRAME[slot]) await frame(over(head, buf), `thumbs/${slot}/${n}.webp`, TS, FRAME[slot]);
      else await fitSquare(buf, `thumbs/${slot}/${n}.webp`, TS);
    }
  }
  // The white tee and the black short crop live in the body: cut them out too.
  const whiteTee = await tee(BODY, [244, 244, 242]);
  await fitSquare(await sharp(whiteTee, { raw: { width: N, height: N, channels: 4 } }).resize(T, T).raw().toBuffer(), "thumbs/top/tee.webp", TS);
  await frame(await headWithCrop(""), "thumbs/hair/crop.webp", TS, FRAME.hair);
  // Skin tones and expressions are the face itself.
  const HEAD = [0.28, 0.08, 0.72, 0.6];
  for (const k of Object.keys(BASES)) {
    const base = await rawAt(path.join(OUT, `base/${k}.webp`));
    await fitSquare(base, `thumbs/tone/${k}.webp`, TS, HEAD);
    const [face, tone] = k.split("-");
    for (const e of ["wink", "wow"]) {
      const f = path.join(OUT, `face/${e}-${face}-${tone}.webp`);
      if (!fs.existsSync(f)) continue;
      const withFace = await sharp(base, { raw: { width: T, height: T, channels: 4 } })
        .composite([{ input: await rawAt(f), raw: { width: T, height: T, channels: 4 } }]).raw().toBuffer();
      await fitSquare(withFace, `thumbs/expression/${e}-${k}.webp`, TS, HEAD);
    }
  }
  // Face details: each one on each face, in each tone.
  for (const k of Object.keys(BASES)) {
    const base = await rawAt(path.join(OUT, `base/${k}.webp`));
    for (const d of ["freckles", "blush", "both"]) {
      const withDetail = over(base, await rawAt(path.join(OUT, `details/${d}.webp`)));
      await fitSquare(withDetail, `thumbs/details/${d}-${k}.webp`, TS, HEAD);
    }
  }
  // Tab icons: one representative thumbnail per category, plus the backdrop tile.
  const ICONS = { skin: "tone/a-t3", face: "expression/wink-a-t3", hair: "hair/afro", beard: "beard/full",
    top: "top/hoodie", hat: "hat/bucket", eyes: "eyes/shades", gear: "gear/binoculars" };
  fs.mkdirSync(path.join(OUT, "icons"), { recursive: true });
  for (const [n, src] of Object.entries(ICONS)) fs.copyFileSync(path.join(OUT, `thumbs/${src}.webp`), path.join(OUT, `icons/${n}.webp`));
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 128 128">
    <rect x="14" y="14" width="100" height="100" rx="26" fill="#FF9825"/>
    <g fill="none" stroke="#fff" stroke-opacity="0.8" stroke-width="5" stroke-linecap="round">
      <path d="M36 54c8-14 28-15 37-6s4 24-9 26-32-5-28-20z"/><path d="M49 56c4-6 13-6 16-1s-1 10-6 11-12-4-10-10z"/>
      <path d="M26 96c17-8 32-6 45 2s27 7 33 2"/></g></svg>`);
  await sharp(tile).webp({ quality: 90 }).toFile(path.join(OUT, "icons", "backdrop.webp"));
}
for (const p of ["map", "drops", "dots", "grid", "waves", "coins", "rays", "stripes"]) if (want(`bg/${p}`)) await write(`bg/${p}.webp`, patternSvg(p));
console.log("kit built in", OUT);
