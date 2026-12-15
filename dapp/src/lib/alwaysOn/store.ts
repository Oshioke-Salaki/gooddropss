// Where always-on campaigns live in Redis, and typed reads and writes.
//
// Who writes what:
//   campaign doc        the API (sponsor and admin actions)
//   totals, drops, known, day, pending, log, health
//                       the engine only, under the run lock
// So a sponsor editing their settings can never race the engine's money records.

import type { AonCampaign } from "@/lib/alwaysOn/config";
import { fromJson, toJson, ZERO, type Totals } from "@/lib/alwaysOn/ledger";

/** The slice of @upstash/redis used here (FakeRedis implements it for tests). */
export interface Kv {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }): Promise<"OK" | null>;
  mget<T = unknown[]>(...keys: string[]): Promise<T>;
  del(...keys: string[]): Promise<number>;
  incrby(key: string, by: number): Promise<number>;
  expire(key: string, s: number): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  smembers<T = string[]>(key: string): Promise<T>;
  zadd(key: string, entry: { score: number; member: string }): Promise<number | null>;
  zrem(key: string, ...members: string[]): Promise<number>;
  zrange<T = string[]>(key: string, start: number | string, stop: number | string, opts?: { byScore?: boolean; withScores?: boolean; rev?: boolean }): Promise<T>;
  smismember(key: string, members: string[]): Promise<number[]>;
  /** Commands sent together in one round trip, run in order. */
  pipeline(): KvPipe;
}

export interface KvPipe {
  get(key: string): KvPipe;
  set(key: string, value: unknown, opts?: { nx?: boolean; ex?: number }): KvPipe;
  del(...keys: string[]): KvPipe;
  incrby(key: string, by: number): KvPipe;
  expire(key: string, s: number): KvPipe;
  sadd(key: string, ...members: string[]): KvPipe;
  zadd(key: string, entry: { score: number; member: string }): KvPipe;
  zremrangebyscore(key: string, min: number, max: number): KvPipe;
  zrem(key: string, ...members: string[]): KvPipe;
  zrange(key: string, start: number | string, stop: number | string, opts?: { withScores?: boolean }): KvPipe;
  exec<T = unknown[]>(): Promise<T>;
}

export const aonKeys = {
  campaign: (id: string) => `gd:aon:c:${id}`,
  /** Every campaign id. */
  index: () => `gd:aon:index`,
  /** A sponsor's campaign ids. */
  byOwner: (addr: string) => `gd:aon:owner:${addr.toLowerCase()}`,
  totals: (id: string) => `gd:aon:tot:${id}`,
  /** Drops not yet settled (live, or expired and not yet taken back): id -> expiry. */
  drops: (id: string) => `gd:aon:drops:${id}`,
  /** Every drop id this campaign ever placed, so a crash-recovered drop is never counted twice. */
  known: (id: string) => `gd:aon:known:${id}`,
  /** G$ placed on one Lagos day. */
  day: (id: string, dayKey: string) => `gd:aon:day:${id}:${dayKey}`,
  /** Activity, newest last: score = unix time, member = JSON. */
  log: (id: string) => `gd:aon:log:${id}`,
  /** The one money transaction in flight (the seeding wallet sends one at a time). */
  pending: () => `gd:aon:pending`,
  lock: () => `gd:aon:lock`,
  health: () => `gd:aon:health`,
  /** Used signatures (replay guard). */
  sigUsed: (h: string) => `gd:aon:sig:${h}`,
  /** A shared impact report's link: token -> campaign id. */
  share: (token: string) => `gd:aon:share:${token}`,
  /** The worked-out impact report, cached briefly. */
  report: (id: string) => `gd:aon:report:${id}`,
} as const;

export type OpKind = "pull" | "create" | "reclaim" | "refund";

/** A money transaction the engine is about to send or has sent. */
export interface PendingOp {
  kind: OpKind;
  campaignId: string;
  /** Per drop for create, total for pull/refund; for reclaim see amounts. */
  wei: string;
  /** The seeding wallet's next nonce when we decided to send. */
  nonce: number;
  tx?: string;
  at: number;
  /** create: Lagos day it counts toward, expiry, clue. */
  dayKey?: string;
  expiry?: number;
  /** reclaim: drop ids, their amounts, and the campaign each belongs to (one take-back can span campaigns). */
  ids?: string[];
  amounts?: string[];
  cids?: string[];
  /** create for one shop cashback: the cashback it pays (lib/cashback). */
  ref?: string;
}

export interface LogEntry {
  at: number;
  kind: OpKind | "claimed" | "adopted" | "note";
  g: number;
  tx?: string;
  count?: number;
  text?: string;
}

export interface CampaignHealth {
  plan: string;            // seed | skip reason | error text
  placed?: number;         // drops placed this run
  at: number;
}

export interface Health {
  at: number;
  seeder: string;
  ready: boolean;
  /** Why money movements are stopped, if they are. */
  blocked?: string;
  celoWei: string;
  gBalanceWei: string;
  heldSumWei: string;
  campaigns: Record<string, CampaignHealth>;
}

export async function getCampaign(kv: Kv, id: string): Promise<AonCampaign | null> {
  const c = await kv.get<AonCampaign>(aonKeys.campaign(id));
  return c && typeof c === "object" ? c : null;
}

export async function saveCampaign(kv: Kv, c: AonCampaign): Promise<void> {
  await kv.set(aonKeys.campaign(c.id), c);
}

export async function listCampaigns(kv: Kv, ids?: string[]): Promise<AonCampaign[]> {
  const all = ids ?? (await kv.smembers<string[]>(aonKeys.index()));
  if (!all.length) return [];
  const rows = await kv.mget<(AonCampaign | null)[]>(...all.map(aonKeys.campaign));
  return rows.filter((c): c is AonCampaign => !!c && typeof c === "object").sort((a, b) => a.createdAt - b.createdAt);
}

export async function getTotals(kv: Kv, id: string): Promise<Totals> {
  const j = await kv.get<Record<string, string>>(aonKeys.totals(id));
  return j ? fromJson(j) : ZERO;
}

export async function saveTotals(kv: Kv, id: string, t: Totals): Promise<void> {
  await kv.set(aonKeys.totals(id), toJson(t));
}

/** A log entry as a sorted-set member. A short random tag keeps two entries in the same second apart. */
export function logMember(e: LogEntry): { score: number; member: string } {
  return { score: e.at, member: JSON.stringify({ ...e, n: Math.random().toString(36).slice(2, 8) }) };
}

/** Log entries older than this are dropped as new ones are written. */
export const LOG_KEEP_S = 180 * 86_400;

export async function readLog(kv: Kv, id: string, limit = 50): Promise<LogEntry[]> {
  const rows = await kv.zrange<string[]>(aonKeys.log(id), 0, -1, { rev: true });
  return rows.slice(0, limit).map((r) => {
    try { const o = typeof r === "string" ? JSON.parse(r) : r; delete o.n; return o as LogEntry; } catch { return null; }
  }).filter((x): x is LogEntry => !!x);
}

export async function placedToday(kv: Kv, id: string, dayKey: string): Promise<number> {
  return Number((await kv.get<number | string>(aonKeys.day(id, dayKey))) ?? 0) || 0;
}
