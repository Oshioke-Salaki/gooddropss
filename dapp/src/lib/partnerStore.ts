// Who came through a partner app, and how signing in went. Server only.

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { ngDay } from "@/lib/valoraStats";
import { PARTNER_VIAS, sumPartnerSteps, type PartnerSeen, type PartnerStep, type PartnerVia } from "@/lib/partnerStats";

const STEP_TTL_S = 120 * 86_400;

export async function recordPartnerWallet(redis: Redis, partner: string, via: PartnerVia, address: string, now: number): Promise<void> {
  const member = `${partner}:${via}:${address}`;
  await redis.pipeline()
    .zadd(keys.partnerFirst(), { nx: true }, { score: now, member })
    .zadd(keys.partnerLast(), { score: now, member })
    .exec();
}

export async function recordPartnerStep(redis: Redis, partner: string, step: PartnerStep, now: number): Promise<void> {
  const k = keys.partnerSteps(ngDay(now));
  await redis.pipeline().hincrby(k, `${partner}:${step}`, 1).expire(k, STEP_TTL_S).exec();
}

/**
 * Everything /admin/partners needs from storage, in one round trip: who came, the
 * sign-in steps of the last 7 days in Nigeria (today included), and how many
 * friends each referrer has brought.
 */
export async function loadPartnerData(redis: Redis, ids: string[], now: number) {
  const p = redis.pipeline();
  for (const k of [keys.partnerFirst(), keys.partnerLast(), keys.referralLeaders()]) p.zrange(k, 0, -1, { withScores: true });
  for (let i = 0; i < 7; i++) p.hgetall(keys.partnerSteps(ngDay(now - i * 86_400)));
  const [first, last, leaders, ...days] = await p.exec<unknown[]>();

  const lastAt = new Map(pairs(last));
  const seen = pairs(first).flatMap(([member, at]): PartnerSeen[] => {
    const [partner, v, address] = member.split(":");
    const via = PARTNER_VIAS.find((x) => x === v);
    return via && address ? [{ partner, via, address, first: at, last: lastAt.get(member) ?? at }] : [];
  });
  return { seen, steps: sumPartnerSteps(ids, days as (Record<string, unknown> | null)[]), invites: pairs(leaders) };
}

/** [member, score, member, score…] as pairs. */
function pairs(flat: unknown): [string, number][] {
  const a = flat as (string | number)[], out: [string, number][] = [];
  for (let i = 0; i < a.length; i += 2) out.push([String(a[i]), Number(a[i + 1])]);
  return out;
}
