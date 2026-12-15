// Server wiring for the always-on engine: real Redis, the seeding wallet, and
// map facts from the drop mirror, places and the coverage view. Each source is
// loaded at most once per run, and only if the run needs it.
//
// Server only.

import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { fetchAllDrops } from "@/lib/subgraph";
import type { CoverageHunter, CoveragePlace } from "@/lib/coverage";
import type { Landmark } from "@/types";
import { runEngine, type Facts, type RunResult } from "@/lib/alwaysOn/engine";
import { seederChain } from "@/lib/alwaysOn/seeder";
import { candidatesFrom, cellStatusFrom, liveOnMap, seederDropsFrom } from "@/lib/alwaysOn/facts";
import { aonKeys, readLog, type Health, type Kv } from "@/lib/alwaysOn/store";
import { lagosClock } from "@/lib/alwaysOn/schedule";
import { fromJson, summary } from "@/lib/alwaysOn/ledger";
import type { AonCampaign } from "@/lib/alwaysOn/config";
import type { AonView } from "@/lib/alwaysOn/view";
import { publicClient } from "@/lib/publicClient";
import { GOOD_DROPS_ADDRESS, GOOD_DROPS_ABI } from "@/lib/contracts";
import { LIMITS } from "@/lib/alwaysOn/config";
import { AON_SEEDER } from "@/lib/alwaysOn/address";
import { buildReport, campaignDrops, firstFinds, reportCampaign, type AonReport } from "@/lib/alwaysOn/report";
import { resolveRoots } from "@/lib/roots";
import { DROP_STATUS } from "@/types";

/** Matches the cron schedule in vercel.json. */
export const RUN_EVERY_MIN = 10;

function once<T>(f: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= f());
}

export function serverFacts(redis: Redis, seeder: string): Facts {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const drops = once(() => fetchAllDrops());
  const places = once(async (): Promise<CoveragePlace[]> => {
    const ids = await redis.smembers(keys.landmarksIndex());
    if (!ids.length) return [];
    const raw = await redis.mget<(string | Landmark | null)[]>(...ids.map((id) => keys.landmark(id)));
    return raw
      .map((r) => { try { return typeof r === "string" ? (JSON.parse(r) as Landmark) : r; } catch { return null; } })
      .filter((l): l is Landmark => !!l && l.status === "active")
      .map((l) => ({ name: l.name, lat: l.lat, lng: l.lng }));
  });
  const hunters = once(async (): Promise<CoverageHunter[]> => {
    const raw = await redis.hgetall<Record<string, string>>(keys.huntersLoc());
    return Object.values(raw ?? {}).map((v) => { const [lat, lng, ts] = String(v).split(",").map(Number); return { lat, lng, ts }; });
  });
  return {
    liveDrops: async () => liveOnMap(await drops(), nowSec()),
    candidates: async () => { const [p, d] = await Promise.all([places(), drops()]); return candidatesFrom(p, d, nowSec()); },
    cellStatus: async () => { const [h, d, p] = await Promise.all([hunters(), drops(), places()]); return cellStatusFrom(h, d, p, nowSec()); },
    seederDrops: async () => seederDropsFrom(await drops(), seeder),
  };
}

export async function runAlwaysOn(redis: Redis, budgetMs: number): Promise<RunResult | { ran: false; reason: string }> {
  const c = seederChain();
  if ("error" in c) return { ran: false, reason: c.error };
  return runEngine({
    kv: redis as unknown as Kv,
    chain: c.chain,
    facts: serverFacts(redis, c.chain.seeder),
    runEveryMin: RUN_EVERY_MIN,
    budgetMs,
  });
}

/** Views for a list of campaigns in one round trip (plus one per log when asked). */
export async function viewsFor(kv: Kv, list: AonCampaign[], opts: { log?: boolean } = {}): Promise<AonView[]> {
  if (!list.length) return [];
  const day = lagosClock(Math.floor(Date.now() / 1000)).dayKey;
  const p = kv.pipeline();
  p.get(aonKeys.health());
  for (const c of list) p.get(aonKeys.totals(c.id)).zrange(aonKeys.drops(c.id), 0, -1).get(aonKeys.day(c.id, day));
  const out = await p.exec<unknown[]>();
  const health = (out[0] as Health | null) ?? null;
  const logs = opts.log ? await Promise.all(list.map((c) => readLog(kv, c.id, 30))) : null;
  return list.map((c, i) => {
    const t = fromJson(out[1 + i * 3] as Record<string, string> | null);
    const h = health?.campaigns?.[c.id];
    return {
      campaign: c,
      money: summary(t, c.totalBudgetG),
      liveDrops: ((out[2 + i * 3] as unknown[]) ?? []).length,
      placedTodayG: Number(out[3 + i * 3] ?? 0) || 0,
      plan: h ? { code: h.plan, at: h.at, ...(h.placed ? { placed: h.placed } : {}) } : null,
      ...(logs ? { log: logs[i] } : {}),
    };
  });
}

/** Drop sizes the contract allows now, cached for an hour per instance. */
let boundsCache: { at: number; v: { minG: number; maxG: number } } | null = null;
export async function dropBounds(): Promise<{ minG: number; maxG: number }> {
  if (boundsCache && Date.now() - boundsCache.at < 3_600_000) return boundsCache.v;
  try {
    const [mn, mx] = await Promise.all([
      publicClient.readContract({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, functionName: "minDropAmount" }) as Promise<bigint>,
      publicClient.readContract({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, functionName: "maxDropAmount" }) as Promise<bigint>,
    ]);
    const v = { minG: Math.max(1, Math.ceil(Number(mn) / 1e18)), maxG: Math.floor(Number(mx) / 1e18) };
    boundsCache = { at: Date.now(), v };
    return v;
  } catch {
    return { minG: LIMITS.contractMinG, maxG: LIMITS.contractMaxG };
  }
}

/** How long a worked-out report is reused. The numbers move as drops are found, not by the second. */
export const REPORT_TTL_S = 600;

/**
 * A campaign's impact report, cached for REPORT_TTL_S so a busy shared link costs
 * one build per 10 minutes. The campaign's own facts (name, status) always come
 * from the live record, so an edit shows at once.
 */
export async function reportFor(kv: Kv, c: AonCampaign): Promise<AonReport> {
  const hit = await kv.get<AonReport>(aonKeys.report(c.id)).catch(() => null);
  if (hit && hit.v === 1) return { ...hit, campaign: reportCampaign(c) };

  const [all, known] = await Promise.all([fetchAllDrops(), kv.smembers<string[]>(aonKeys.known(c.id))]);
  const mine = AON_SEEDER ? campaignDrops(all, c.id, AON_SEEDER, new Set(known)) : [];
  let rootOf = new Map<string, string>();
  let firstFindOf = new Map<string, number>();
  if (mine.some((d) => d.status === DROP_STATUS.Claimed)) {
    // Every finder's wallets fold to one person, and "new to GoodDrops" needs each
    // person's first find anywhere, so resolve every claimer (cached across the app).
    const claimers = [...new Set(all.filter((d) => d.status === DROP_STATUS.Claimed).map((d) => d.claimer.toLowerCase()))];
    rootOf = await resolveRoots(claimers);
    firstFindOf = firstFinds(all, rootOf);
  }
  const report = buildReport({ campaign: c, drops: mine, rootOf, firstFindOf, nowS: Math.floor(Date.now() / 1000) });
  await kv.set(aonKeys.report(c.id), report, { ex: REPORT_TTL_S }).catch(() => null);
  return report;
}

/** The campaign behind a share link, or null when the link was never made or was turned off. */
export async function sharedCampaign(kv: Kv, token: string): Promise<AonCampaign | null> {
  const id = await kv.get<string>(aonKeys.share(token));
  if (!id) return null;
  const c = await kv.get<AonCampaign>(aonKeys.campaign(id));
  return c && c.shareToken === token ? c : null;
}
