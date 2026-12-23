// Settings for our gas server. Server only.
//
// The switch lives in Redis so the owner can turn it off in a second from the
// admin health page, with no redeploy. Nothing saved means off.

import { keccak256, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { normalizePk } from "@/lib/pk";
import { getRedis, keys } from "@/lib/redis";

/** Reads an env number, ignoring anything that isn't a positive number. */
const env = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Millionths of a CELO: how the budget is counted (see scripts.ts). */
export const MICRO = 1_000_000;
/** Wei → millionths of a CELO, rounded up so we never undercount. */
export const toMicro = (wei: bigint): number => Number((wei + 999_999_999_999n) / 1_000_000_000_000n);

export const LIMITS = {
  /** CELO we'll spend in a UTC day. Busiest day so far: 1,107 actions, about 85 CELO. */
  dailyCelo: env("GAS_DAILY_CELO", 150),
  /** The part of it for wallets doing their first ever action. */
  dailyJoinCelo: env("GAS_DAILY_JOIN_CELO", 20),
  /** CELO for one person in a day. 40 cash outs, the dearest action, come to about 10. */
  personCelo: env("GAS_PERSON_CELO", 15),
  /** Requests per connection. Generous: whole campuses and phone networks share one address. */
  ipPerMinute: env("GAS_IP_PER_MINUTE", 60),
  ipPerDay: env("GAS_IP_PER_DAY", 1000),
  /** Requests per wallet per minute, however they end. */
  tryPerMinute: env("GAS_TRY_PER_MINUTE", 20),
  /** Celo's price floor is 200 gwei (Dec 2026). Above this we stop paying. */
  maxBaseFeeGwei: env("GAS_MAX_GWEI", 600),
  /** Warn below this. About three normal days. */
  lowCelo: env("GAS_LOW_CELO", 100),
};

/** Gas caps for one request. The dearest real action, a cash out, uses about 1.2M. */
export const MAX_CALL_GAS = 3_500_000n;
export const MIN_VERIFICATION_GAS = 60_000n;
export const MAX_VERIFICATION_GAS = 200_000n;
/** Transactions waiting at once: nodes hold about 16 per wallet. */
export const MAX_WAITING = 12;

// ── The wallet ───────────────────────────────────────────────────────────────
/** Keys with another job. The gas wallet must hold nothing but CELO for fees. */
const OTHER_KEYS = ["GAS_FAUCET_KEY", "GPS_SIGNER_KEY", "BADGE_SIGNER_KEY", "BADGE_RELAYER_KEY", "AON_SEEDER_KEY"];

let cached: { raw: string | undefined; account: PrivateKeyAccount | null } | null = null;
/** The gas wallet, or null if its key is missing, malformed or shared with another job. */
export function gasWallet(): PrivateKeyAccount | null {
  const raw = process.env.GAS_WALLET_PRIVATE_KEY;
  if (cached && cached.raw === raw) return cached.account;
  const pk = normalizePk(raw);
  const shared = !!pk && OTHER_KEYS.some((k) => normalizePk(process.env[k]) === pk);
  if (shared) console.error("[gas] GAS_WALLET_PRIVATE_KEY is used for another job; refusing to use it");
  cached = { raw, account: pk && !shared ? privateKeyToAccount(pk) : null };
  return cached.account;
}

// ── The switch ───────────────────────────────────────────────────────────────
export type Mode = {
  mode: "off" | "testers" | "share" | "everyone";
  /** For "share": percent of wallets, 1 to 99. The same wallets stay in as it grows. */
  share: number;
  /** Wallets that are in whenever the server isn't off. */
  testers: string[];
};
export const MODE_OFF: Mode = { mode: "off", share: 10, testers: [] };
const ADDR = /^0x[0-9a-f]{40}$/;

/** Clean up a saved or submitted setting; null if it isn't one. */
export function parseMode(v: unknown): Mode | null {
  let o = v as Record<string, unknown> | null;
  if (typeof v === "string") { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== "object" || !["off", "testers", "share", "everyone"].includes(String(o.mode))) return null;
  const share = Math.round(Number(o.share));
  const testers = Array.isArray(o.testers) ? o.testers.map((t) => String(t).trim().toLowerCase()) : [];
  if (testers.length > 50 || testers.some((t) => !ADDR.test(t))) return null;
  return { mode: o.mode as Mode["mode"], share: Number.isFinite(share) ? Math.min(99, Math.max(1, share)) : 10, testers: [...new Set(testers)] };
}

/** The live setting. Throws if storage can't be read: callers treat that as off. */
export async function readMode(opts: { fresh?: boolean } = {}): Promise<Mode> {
  const load = async () => {
    const redis = getRedis();
    if (!redis) throw new Error("storage unavailable");
    return parseMode(await redis.get(keys.gwMode())) ?? MODE_OFF;
  };
  // A few seconds of cache at most. Never `memo` here: it serves an old value when
  // a read fails, and an old "on" must not outlive the switch.
  if (!opts.fresh && modeHit && Date.now() - modeHit.at < 5_000) return modeHit.mode;
  const mode = await load();
  modeHit = { at: Date.now(), mode };
  return mode;
}
let modeHit: { at: number; mode: Mode } | null = null;

export async function saveMode(mode: Mode): Promise<void> {
  const redis = getRedis();
  if (!redis) throw new Error("storage unavailable");
  await redis.set(keys.gwMode(), JSON.stringify(mode));
  modeHit = null;
}

/** Is our gas server on for this wallet? */
export function isOn(m: Mode, address: string): boolean {
  const a = address.toLowerCase();
  if (m.mode === "off") return false;
  if (m.mode === "everyone" || m.testers.includes(a)) return true;
  return m.mode === "share" && parseInt(keccak256(a as Hex).slice(2, 10), 16) % 100 < m.share;
}
