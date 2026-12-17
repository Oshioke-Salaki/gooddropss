// Who came through Valora, and how connecting went. Server only.
// Wallets: first and last seen, per way of signing in. Steps: one counter hash per day.

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { ngDay, sumSteps, type ValoraSeen, type ValoraStep, type ValoraVia } from "@/lib/valoraStats";

const STEP_TTL_S = 120 * 86_400;

export async function recordValoraWallet(redis: Redis, address: string, via: ValoraVia, now: number): Promise<void> {
  await Promise.all([
    redis.zadd(keys.valoraFirst(via), { nx: true }, { score: now, member: address }),
    redis.zadd(keys.valoraLast(via), { score: now, member: address }),
  ]);
}

export async function recordValoraStep(redis: Redis, step: ValoraStep, now: number): Promise<void> {
  const k = keys.valoraSteps(ngDay(now));
  await redis.hincrby(k, step, 1);
  await redis.expire(k, STEP_TTL_S);
}

export async function loadValoraSeen(redis: Redis, via: ValoraVia): Promise<ValoraSeen[]> {
  const [first, last] = await Promise.all([
    redis.zrange<(string | number)[]>(keys.valoraFirst(via), 0, -1, { withScores: true }),
    redis.zrange<(string | number)[]>(keys.valoraLast(via), 0, -1, { withScores: true }),
  ]);
  const lastAt = new Map<string, number>();
  for (let i = 0; i < last.length; i += 2) lastAt.set(String(last[i]), Number(last[i + 1]));
  const out: ValoraSeen[] = [];
  for (let i = 0; i < first.length; i += 2) {
    const address = String(first[i]), at = Number(first[i + 1]);
    out.push({ address, first: at, last: lastAt.get(address) ?? at });
  }
  return out;
}

/** Connection steps over the last 7 days in Nigeria, today included. */
export async function loadValoraSteps(redis: Redis, now: number) {
  return sumSteps(await Promise.all(Array.from({ length: 7 }, (_, i) =>
    redis.hgetall<Record<string, unknown>>(keys.valoraSteps(ngDay(now - i * 86_400))))));
}
