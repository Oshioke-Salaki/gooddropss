// How our gas server is doing, for the admin pages. Reads only.

import { keys } from "@/lib/redis";
import { memo } from "@/lib/serverCache";
import { sponsorDay } from "@/lib/sponsorLimits";
import { walletState } from "./chain";
import { LIMITS, MICRO, gasWallet, readMode, type Mode } from "./config";
import { HEAL_AFTER_MS } from "./heal";
import { waiting, type Db } from "./store";

export type GasDay = {
  day: string;
  /** CELO spent on network fees. */
  celo: number;
  /** Worked; ran but the action itself failed; empty ones that kept the queue moving. */
  ok: number; failed: number; empty: number;
  /** Why requests were turned away: code → times. */
  refused: Record<string, number>;
};
export type GasLevel = "ok" | "low" | "empty";
export type GasStatus = {
  /** False when GAS_WALLET_PRIVATE_KEY isn't set (or is used for another job). */
  ready: boolean;
  wallet: string | null;
  mode: Mode;
  celo: number | null;
  level: GasLevel;
  lowCelo: number;
  /** Days the balance lasts at the pace of recent days; null until there's a full day to go by. */
  daysLeft: number | null;
  /** Sent and not yet confirmed; stuck if the oldest has waited too long. */
  waiting: number; stuck: boolean;
  /** CELO counted against today's limit, including what's under way. */
  budget: { used: number; max: number };
  /** Every free action today, ours and Alchemy's. */
  freeToday: number;
  days: GasDay[];
};

const round = (n: number, places = 3) => Number(n.toFixed(places));
export const levelOf = (celo: number): GasLevel => (celo < 1 ? "empty" : celo < LIMITS.lowCelo ? "low" : "ok");

export function parseDay(day: string, h: Record<string, unknown> | null): GasDay {
  const n = (k: string) => Number(h?.[k] ?? 0) || 0;
  const refused: Record<string, number> = {};
  for (const k of Object.keys(h ?? {})) if (k.startsWith("no:")) refused[k.slice(3)] = n(k);
  return { day, celo: round(n("spent") / MICRO), ok: n("ok"), failed: n("failed"), empty: n("empty"), refused };
}

/** Days of CELO left, from the finished days we actually paid for something. */
export function daysLeft(celo: number, days: GasDay[], today: string): number | null {
  const full = days.filter((d) => d.day !== today && d.celo > 0);
  if (!full.length) return null;
  return Math.floor(celo / (full.reduce((s, d) => s + d.celo, 0) / full.length));
}

export async function readStatus(d: Db, now = new Date()): Promise<GasStatus> {
  const account = gasWallet();
  const today = sponsorDay(now);
  const list = Array.from({ length: 7 }, (_, i) => sponsorDay(new Date(now.getTime() - i * 86_400_000)));
  const [mode, hashes, used, free, chain, queue] = await Promise.all([
    readMode({ fresh: true }),
    Promise.all(list.map((x) => d.hgetall(keys.gwStats(x)))),
    d.get(keys.gwBudget(today)), d.get(keys.sponsorDay(today)),
    account ? walletState(account.address).catch(() => null) : null,
    account ? waiting(d, account.address) : [],
  ]);
  const days = hashes.map((h, i) => parseDay(list[i], h));
  const celo = chain ? round(Number(chain.balance / 10n ** 12n) / 1e6, 2) : null;
  return {
    ready: !!account, wallet: account?.address ?? null, mode, celo,
    level: celo === null ? "ok" : levelOf(celo), lowCelo: LIMITS.lowCelo,
    daysLeft: celo === null ? null : daysLeft(celo, days, today),
    waiting: queue.length, stuck: queue.some((w) => now.getTime() - w.at > HEAL_AFTER_MS * 2),
    budget: { used: round(Number(used ?? 0) / MICRO, 2), max: LIMITS.dailyCelo },
    freeToday: Number(free ?? 0) || 0, days,
  };
}

/** Just enough for the warning on every admin page. Null when there's nothing to warn about. */
export async function lowBalance(): Promise<{ wallet: string; celo: number; level: Exclude<GasLevel, "ok"> } | null> {
  const account = gasWallet();
  if (!account || (await readMode()).mode === "off") return null;
  // Every open admin tab asks this; once a minute is plenty.
  const celo = await memo(`gas:low:${account.address}`, 60_000, async () => Number((await walletState(account.address)).balance / 10n ** 12n) / 1e6);
  const level = levelOf(celo);
  return level === "ok" ? null : { wallet: account.address, celo: round(celo, 1), level };
}
