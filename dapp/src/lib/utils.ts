export function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatG$(wei: bigint): string {
  const n = Number(wei) / 1e18;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1) return n % 1 === 0 ? n.toFixed(0) : n.toFixed(2);
  if (n === 0) return "0";  // an empty balance reads "0", not "0.0000"
  return n.toFixed(4);
}

export function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

// G$ → USD rate. Configurable so it can track the real oracle price without a
// code change. Default checked 19 Dec 2026 against two real prices: a GoodCash
// top-up quote (₦5,000 → 28,915 G$ at ₦1,488 per dollar, about $0.000116) and a
// returned withdrawal (6,534 G$ → 0.707 dollars after GoodDollar's 10%). The
// old default, 0.0000117, was ten times too low.
const GDOLLAR_USD_RATE = Number(
  process.env.NEXT_PUBLIC_GDOLLAR_USD ?? "0.000115",
);

/** USD value of a G$ (wei) amount as a number. */
export function gDollarUsd(wei: bigint): number {
  return (Number(wei) / 1e18) * GDOLLAR_USD_RATE;
}

/**
 * Human "≈ $X" string for a G$ amount, or null when the value rounds below one
 * cent (so the UI can gracefully omit a depressing sub-cent figure).
 */
export function formatUsdApprox(wei: bigint): string | null {
  const usd = gDollarUsd(wei);
  if (usd < 0.01) return null;
  if (usd < 1) return `≈ $${usd.toFixed(2)}`;
  if (usd < 1000) return `≈ $${usd.toFixed(usd % 1 === 0 ? 0 : 2)}`;
  return `≈ $${(usd / 1000).toFixed(1)}k`;
}

export function timeLeft(expiry: number): string {
  const diff = expiry - Math.floor(Date.now() / 1000);
  if (diff <= 0) return "Expired";
  if (diff < 60) return `${diff}s`;
  if (diff < 3_600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86_400)
    return `${Math.floor(diff / 3_600)}h ${Math.floor((diff % 3_600) / 60)}m`;
  return `${Math.floor(diff / 86_400)}d ${Math.floor((diff % 86_400) / 3_600)}h`;
}

export function gpsToDeg(raw: number): number {
  return raw / 1_000_000;
}

export function degToGps(deg: number): number {
  return Math.round(deg * 1_000_000);
}

// ─── Flash drops ─────────────────────────────────────────────────────────────
// A drop is "flash" if it was originally created with ≤ 1 hour duration.

import type { Drop } from "@/types";
import { DROP_STATUS } from "@/types";

export function isFlashDrop(drop: Drop): boolean {
  if (drop.status !== DROP_STATUS.Active) return false;
  if (drop.expiry < Math.floor(Date.now() / 1000)) return false;
  if (!drop.createdAt) return false;
  return drop.expiry - drop.createdAt <= 3600;
}

// ─── Rarity ──────────────────────────────────────────────────────────────────

export type DropRarity = "common" | "uncommon" | "rare" | "legendary";

export function getDropRarity(amountWei: bigint): DropRarity {
  const g = Number(amountWei) / 1e18;
  if (g >= 200) return "legendary";
  if (g >= 50) return "rare";
  if (g >= 10) return "uncommon";
  return "common";
}

export const RARITY = {
  common: {
    label: "Common",
    color: "#666666",
    textColor: "#fff",
    glowRgb: "102,102,102",
    animClass: "",
  },
  uncommon: {
    label: "Uncommon",
    color: "#BFFD00",
    textColor: "#111",
    glowRgb: "191,253,0",
    animClass: "pin-pulse-uncommon",
  },
  rare: {
    label: "Rare",
    color: "#00CFFF",
    textColor: "#111",
    glowRgb: "0,207,255",
    animClass: "pin-pulse-rare",
  },
  legendary: {
    label: "Legendary",
    color: "#FFD700",
    textColor: "#111",
    glowRgb: "255,215,0",
    animClass: "pin-pulse-legendary",
  },
} as const;

// ─── Bearing ─────────────────────────────────────────────────────────────────

// Opens Google Maps with walking directions on both iOS and Android.
// Uses comgooglemaps:// deep link on iOS (falls back to web if app not installed).
export function openGoogleMapsWalking(lat: number, lng: number) {
  const webUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);

  if (isIOS) {
    // Try opening the Google Maps app; if not installed, fall back to web
    const appUrl = `comgooglemaps://?daddr=${lat},${lng}&directionsmode=walking`;
    const start = Date.now();
    window.location.href = appUrl;
    // After 1.5s — if the app opened, the page will be backgrounded and this won't fire
    const timer = setTimeout(() => {
      if (Date.now() - start < 2000) window.open(webUrl, "_blank");
    }, 1500);
    // Clean up if page visibility changes (app opened successfully)
    const cleanup = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", cleanup);
    };
    document.addEventListener("visibilitychange", cleanup);
  } else {
    // Android: Google Maps web URL triggers the app via intent system
    window.open(webUrl, "_blank", "noopener,noreferrer");
  }
}

export function calculateBearing(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lng2 - lng1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function formatDegrees(raw: number): string {
  const deg = gpsToDeg(raw);
  const abs = Math.abs(deg).toFixed(4);
  return deg >= 0 ? `${abs}°` : `-${abs}°`;
}

// ─── Private drop encoding ────────────────────────────────────────────────────
// Format stored in the on-chain hint field:
//   [P:0xADDRESS]user hint text   ← private, targeted at specific wallet
//   [P:]user hint text             ← private, no specific target
// Plain hint text means a public drop.

// ── Hint encoding reference ───────────────────────────────────────────────────
// [P:0xADDR]hint  — private, targeted at specific wallet
// [P:]hint        — private, no specific target
// [C:id]hint      — public sponsored campaign drop
// [CH:nextId]hint — public chain drop (first stop, links to nextId)
// [P:][CH:id]hint — private chain drop (middle stop, hidden from map)
// [P:][CHL]hint   — private chain drop (last stop, hidden from map)
// [R]hint         — riddle-locked: hunter must answer correctly to claim.
//                   Composes with any of the above (it's the outermost prefix).
// [T:merchantId]hint — public MERCHANT TASK drop: hunter must do an IRL task and
//                   get scanned/approved by the merchant before the claim signs.
// [P:][W]hint     — WELCOME CHEST: a private drop the reward wallet hides for one
//                   new player (lib/welcome). Only that person's claim signs.
// [P:][K:spot.n]hint — SHOP CASHBACK: a private drop the seeding wallet leaves at
//                   a shop for the customer who earned it (lib/cashback).
//
// [R] / [T:] are deliberately recorded ON-CHAIN rather than only in Redis. The
// riddle answer / task record live server-side, but the *existence* of the gate
// must be tamper-proof: it lets the claim gate fail CLOSED when Redis is
// unavailable, instead of silently signing a proof and letting someone skip it.

const PRIVATE_RE = /^\[P:([^\]]*)\]([\s\S]*)/;
const CAMPAIGN_RE = /^\[C:([^\]]+)\]([\s\S]*)/;
const CHAIN_RE = /^\[CH:([^\]]+)\]([\s\S]*)/;
const CHAIN_LAST = /^\[CHL\]([\s\S]*)/;
const RIDDLE_RE = /^\[R\]([\s\S]*)/;
const TASK_RE = /^\[T:([^\]]+)\]([\s\S]*)/;
const EVENT_RE = /^\[E:([a-z0-9]{6,20})\]([\s\S]*)/;
const WELCOME_RE = /^\[W\]([\s\S]*)/;
const CASHBACK_KEY_RE = /^\[K:[A-Za-z0-9_.-]{1,80}\]([\s\S]*)/;
const WELCOME_PREFIX = "[P:][W]";

/** A welcome chest's on-chain clue. Private, so it never shows on the public map. */
export function buildWelcomeHint(hint: string): string {
  return `${WELCOME_PREFIX}${hint}`;
}

/**
 * True for a welcome chest. Read from the chain, so the claim gate can tell a
 * chest apart (and fail closed) even when Redis is down. Only the exact prefix
 * the server writes counts: nobody else can make the reward wallet drop.
 */
export function isWelcomeHint(raw: string): boolean {
  return raw.startsWith(WELCOME_PREFIX);
}

export function parseDropHint(raw: string): {
  isPrivate: boolean;
  target: string | null;
  campaignId: string | null;
  chainNextId: string | null;
  isChainLast: boolean;
  hasRiddle: boolean;
  /** merchant id for a task-locked drop, else null */
  taskMerchantId: string | null;
  /** event id for an event drop ([E:…]), else null — see lib/events */
  eventId: string | null;
  hint: string;
} {
  let rest = raw;
  let isPrivate = false;
  let hasRiddle = false;
  let target: string | null = null;
  let eventId: string | null = null;

  // [R] is written outermost, but tolerate it on either side of [P:…] so a
  // stray ordering can never make a riddle drop look unlocked.
  const takeRiddle = () => {
    const m = rest.match(RIDDLE_RE);
    if (m) {
      hasRiddle = true;
      rest = m[1];
    }
  };

  takeRiddle();

  // Strip [P:...] prefix
  const priv = rest.match(PRIVATE_RE);
  if (priv) {
    isPrivate = true;
    target = priv[1] || null;
    rest = priv[2];
    // A welcome chest's [W] marker is a gate, not clue text.
    const welcome = rest.match(WELCOME_RE);
    if (welcome) rest = welcome[1];
    // So is a cashback drop's [K:…] key.
    const cashback = rest.match(CASHBACK_KEY_RE);
    if (cashback) rest = cashback[1];
  }

  takeRiddle();

  // Event drops are public: [E:id] sits after any [R], never with [P:…].
  if (!isPrivate) {
    const ev = rest.match(EVENT_RE);
    if (ev) {
      eventId = ev[1];
      rest = ev[2];
    }
  }

  // Check remaining for [CHL]
  const chainLast = rest.match(CHAIN_LAST);
  if (chainLast)
    return {
      isPrivate,
      target,
      campaignId: null,
      chainNextId: null,
      isChainLast: true,
      hasRiddle,
      eventId,
      taskMerchantId: null,
      hint: chainLast[1],
    };

  // Check remaining for [CH:id]
  const chain = rest.match(CHAIN_RE);
  if (chain)
    return {
      isPrivate,
      target,
      campaignId: null,
      chainNextId: chain[1],
      isChainLast: false,
      hasRiddle,
      eventId,
      taskMerchantId: null,
      hint: chain[2],
    };

  // Public-drop gates (never private): merchant task, then campaign.
  if (!isPrivate) {
    const task = rest.match(TASK_RE);
    if (task)
      return {
        isPrivate: false,
        target: null,
        campaignId: null,
        chainNextId: null,
        isChainLast: false,
        hasRiddle,
        eventId,
        taskMerchantId: task[1],
        hint: task[2],
      };

    const camp = rest.match(CAMPAIGN_RE);
    if (camp)
      return {
        isPrivate: false,
        target: null,
        campaignId: camp[1],
        chainNextId: null,
        isChainLast: false,
        hasRiddle,
        eventId,
        taskMerchantId: null,
        hint: camp[2],
      };
  }

  return {
    isPrivate,
    target,
    campaignId: null,
    chainNextId: null,
    isChainLast: false,
    hasRiddle,
    eventId,
    taskMerchantId: null,
    hint: rest,
  };
}

// A task-locked drop: public, funded normally, but the claim only signs after
// the merchant scans the hunter's one-time QR and approves. `merchantId` binds
// the drop to a specific merchant so only they can approve its claims.
export function buildTaskHint(hint: string, merchantId: string): string {
  return `[T:${merchantId}]${hint}`;
}

// Applied last, so [R] wraps whatever private/campaign/chain encoding is already there.
export function buildRiddleHint(hint: string): string {
  return `[R]${hint}`;
}

// ── Social ────────────────────────────────────────────────────────────────────
// Every share sheet in the app tags the same accounts. Defined once so the three
// composers (drop, batch drop, claim card) can't drift apart.
export const X_HANDLES = "@gooddropss @gooddollarorg @Celo";
export const X_HASHTAGS = "#GoodDrops #GoodDollar";

export function buildPrivateHint(hint: string, targetAddress: string): string {
  return `[P:${targetAddress}]${hint}`;
}

export function buildPrivateHintNoTarget(hint: string): string {
  return `[P:]${hint}`;
}

export function buildCampaignHint(hint: string, campaignId: string): string {
  return `[C:${campaignId}]${hint}`;
}

// Chain drop builders
export function buildChainHint(hint: string, nextDropId: string): string {
  return `[CH:${nextDropId}]${hint}`;
}

export function buildPrivateChainHint(
  hint: string,
  nextDropId: string,
): string {
  return `[P:][CH:${nextDropId}]${hint}`;
}

export function buildChainLastHint(hint: string): string {
  return `[P:][CHL]${hint}`;
}
