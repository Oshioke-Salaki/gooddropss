// The gas server's storage calls, typed. The rules live in scripts.ts.
// Anything that can't reach storage throws, and the caller refuses to pay.

import type { Hex } from "viem";
import { getRedis, keys } from "@/lib/redis";
import { CANCEL, COMMIT, FILL, REPLACE, RESERVE, SETTLE, TAKE_BACK } from "./scripts";

/** The little of Redis this needs; tests pass their own. */
export interface Db {
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, unknown> | null>;
  get(key: string): Promise<unknown>;
  set(key: string, value: string, opts: { nx: true; ex: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, s: number): Promise<unknown>;
  hincrby(key: string, field: string, n: number): Promise<unknown>;
}
export function db(): Db {
  const r = getRedis();
  if (!r) throw new Error("storage unavailable");
  return r as unknown as Db;
}

type Reply = { s: string; tx?: Hex; which?: string; next?: number };
// Upstash hands back parsed JSON; plain Redis hands back the text.
const parse = <T,>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;
const run = async (d: Db, script: string, k: string[], a: (string | number)[]) => parse<Reply>(await d.eval(script, k, a.map(String)));

/** A request being worked on may be taken over after this long (its server must have died). */
export const LEASE_MS = 45_000;
const SLOT_S = 600;
const COUNTER_S = 36 * 3600; // counters outlive the day they count, then expire

export type Counter = { name: "person" | "day" | "budget" | "join" | "celo"; key: string; amount: number; max: number };
export type OpRef = { id: Hex; slot: string; token: string };
export const opRef = (id: Hex, sender: string, nonce: bigint, token: string): OpRef =>
  ({ id, token, slot: keys.gwSlot(sender, nonce.toString()) });

export const reserve = (d: Db, o: OpRef, counters: Counter[], now = Date.now()) =>
  run(d, RESERVE, [keys.gwOp(o.id), o.slot, ...counters.map((c) => c.key)],
    [o.id, o.token, now, LEASE_MS, SLOT_S, COUNTER_S, ...counters.flatMap((c) => [c.name, c.amount, c.max])]);

export const cancel = (d: Db, o: OpRef) => run(d, CANCEL, [keys.gwOp(o.id), o.slot], [o.id]);

export const commit = (d: Db, wallet: string, o: OpRef, t: { nonce: number; chainNonce: number; tx: Hex; raw: Hex; cost: number }, now = Date.now()) =>
  run(d, COMMIT, [keys.gwOp(o.id), keys.gwNext(wallet), keys.gwOut(wallet)], [o.token, t.nonce, t.chainNonce, t.tx, t.raw, now, o.id, o.slot, t.cost]);

export const takeBack = (d: Db, wallet: string, nonce: number, tx: Hex, now = Date.now()) =>
  run(d, TAKE_BACK, [keys.gwNext(wallet), keys.gwOut(wallet)], [nonce, tx, now]);

export const replace = (d: Db, wallet: string, nonce: number, oldTx: string, newTx: Hex, raw: Hex, empty: boolean) =>
  run(d, REPLACE, [keys.gwOut(wallet)], [nonce, oldTx, newTx, raw, empty ? 1 : 0]);

export const fill = (d: Db, wallet: string, nonce: number, now = Date.now()) =>
  run(d, FILL, [keys.gwNext(wallet), keys.gwOut(wallet), keys.gwDone(wallet)], [nonce, now]);

/** empty: ours, sent to keep the queue moving. lost: used up by something we have no record of. */
export type Result = "ok" | "failed" | "empty" | "lost";
export const settle = (d: Db, wallet: string, day: string, nonce: number, cost: number, result: Result, mined = "") =>
  run(d, SETTLE, [keys.gwOut(wallet), keys.gwStats(day), keys.gwDone(wallet)], [nonce, cost, result, mined]);

/** What we remember about a request, if anything. */
export async function lookUp(d: Db, id: Hex): Promise<{ st: "lease" | "sent" | "dead"; tx?: Hex; till?: number } | null> {
  const v = await d.get(keys.gwOp(id));
  return v ? parse(v) : null;
}

/** A transaction sent (or a gap to fill) and not yet confirmed. `all` lists every version of it. */
export type Waiting = { nonce: number; tx?: Hex; all: Hex[]; raw?: Hex; at: number; id?: Hex; void?: boolean; empty?: boolean; cost?: number };
export async function waiting(d: Db, wallet: string): Promise<Waiting[]> {
  const h = (await d.hgetall(keys.gwOut(wallet))) ?? {};
  return Object.entries(h)
    .map(([n, v]) => { const e = parse<Waiting>(v); return { ...e, nonce: Number(n), all: Array.isArray(e.all) ? e.all : [] }; })
    .sort((a, b) => a.nonce - b.nonce);
}

export const nextNonce = async (d: Db, wallet: string) => Number((await d.get(keys.gwNext(wallet))) ?? 0);

/** Count one try in a short window; true if it's over the limit. */
export async function overRate(d: Db, key: string, max: number, ttlS: number): Promise<boolean> {
  const n = await d.incr(key);
  if (n === 1) await d.expire(key, ttlS);
  return n > max;
}
