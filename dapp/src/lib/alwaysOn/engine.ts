// The always-on engine: one scheduled run settles, takes back, refunds and
// places drops for every always-on campaign.
//
// Money safety:
//   - One run at a time (a lock), and one money transaction at a time (the
//     pending record). Before sending, the engine stores what it is about to
//     do and the wallet's nonce; as soon as the transaction is out it stores
//     the hash. A run that dies anywhere leaves enough to finish the job next
//     time: the receipt says what happened, or the nonce says nothing was sent.
//   - Every ledger change is one pipelined write that also clears the pending
//     record, so nothing is counted twice.
//   - Before moving money the engine checks the seeding wallet holds at least
//     what the campaigns' records say it holds. If not, it stops moving money
//     and says why in the health record.
//
// Cost: one Redis read round trip for every campaign's state, one batched
// chain read for every tracked drop, map data loaded only when a campaign is
// due to place drops, and a run with nothing to do touches no chain at all.

import { resolveArea, type AonCampaign, type Area } from "@/lib/alwaysOn/config";
import { apply, committed, fromJson, held, toG, toJson, toWei, type EntryKind, type Totals } from "@/lib/alwaysOn/ledger";
import { lagosClock, planRun, BATCH_MAX, type Plan } from "@/lib/alwaysOn/schedule";
import { pickSpots, type Candidate, type Pick } from "@/lib/alwaysOn/placement";
import { aonKeys, listCampaigns, logMember, LOG_KEEP_S, type CampaignHealth, type Health, type Kv, type LogEntry, type PendingOp } from "@/lib/alwaysOn/store";
import type { Chain, TxResult } from "@/lib/alwaysOn/chain";
import type { AreaStatus } from "@/lib/coverage";

export const LOCK_S = 290;
/** An expired drop is taken back once it has been expired this long (clock drift between us and the chain). */
export const RECLAIM_GRACE_S = 60;
/** Drops per take-back transaction. */
export const RECLAIM_MAX = 50;
/** How long a sent transaction may stay unconfirmed before we look at the nonce. */
export const PENDING_WAIT_S = 600;
/**
 * Below this the seeding wallet stops. Measured: a 20-drop batch is ~2.1M gas,
 * a 50-drop take-back ~1.6M; at Celo's 200 gwei base fee (Dec 2026) that is
 * ~0.42 and ~0.32 CELO. One CELO covers a full run with room to spare.
 */
export const MIN_CELO_WEI = 10n ** 18n;
/** The contract's clue limit, in bytes. */
export const HINT_MAX_BYTES = 200;
/** Leave this much of the run for writing results. */
const SEND_RESERVE_MS = 45_000;
/** Day counters outlive their day by this much. */
const DAY_TTL_S = 3 * 86_400;
/** Look for drops the records missed this often even when nothing seems wrong. */
const ADOPT_EVERY_S = 3600;

export interface SeederDrop { id: string; campaignId: string; amount: bigint; expiry: number; active: boolean }

/** What the engine reads about the map. Each is called at most once per run, and only when needed. */
export interface Facts {
  /** Every live drop on the map, any dropper. */
  liveDrops(): Promise<{ lat: number; lng: number }[]>;
  /** Named places and spots where drops were found before. */
  candidates(): Promise<Candidate[]>;
  /** Coverage status per ~2 km cell. */
  cellStatus(): Promise<Map<string, AreaStatus>>;
  /** Drops the seeding wallet made with a [C:id] tag, from the indexer. */
  seederDrops(): Promise<SeederDrop[]>;
}

export interface EngineDeps {
  kv: Kv;
  chain: Chain;
  facts: Facts;
  runEveryMin: number;
  /** Wall-clock milliseconds, for the run's time limit. */
  nowMs?: () => number;
  /** How long this run may take. */
  budgetMs?: number;
  rand?: () => number;
}

export type RunResult = { ran: false; reason: "busy" } | { ran: true; health: Health };

/** Clue for a batch: the campaign tag plus the area, cut to the contract's byte limit on a character boundary. */
export function batchHint(campaignId: string, areaLabel: string): string {
  const tag = `[C:${campaignId}]`;
  let clue = `Somewhere in ${areaLabel}`;
  const enc = new TextEncoder();
  while (clue && enc.encode(tag + clue).length > HINT_MAX_BYTES) clue = [...clue].slice(0, -1).join("");
  return tag + clue.trimEnd();
}

export async function runEngine(d: EngineDeps): Promise<RunResult> {
  const token = Math.random().toString(36).slice(2);
  if ((await d.kv.set(aonKeys.lock(), token, { nx: true, ex: LOCK_S })) !== "OK") return { ran: false, reason: "busy" };
  try {
    return { ran: true, health: await new Run(d).go() };
  } finally {
    if ((await d.kv.get(aonKeys.lock())) === token) await d.kv.del(aonKeys.lock());
  }
}

interface Tracked { id: string; expiry: number }

class Run {
  private kv: Kv;
  private chain: Chain;
  private rand: () => number;
  private started: number;
  private nowMs: () => number;
  private budgetMs: number;

  private now = 0;
  private campaigns = new Map<string, AonCampaign>();
  private totals = new Map<string, Totals>();
  private tracked = new Map<string, Tracked[]>();
  private placed = new Map<string, number>();
  private health: Record<string, CampaignHealth> = {};
  private blocked: string | undefined;
  private prepared = false;
  private sentAny = false;
  /** The pending record as last read or written by this run; null once cleared. */
  private open: PendingOp | null = null;

  constructor(private d: EngineDeps) {
    this.kv = d.kv;
    this.chain = d.chain;
    this.rand = d.rand ?? Math.random;
    this.nowMs = d.nowMs ?? Date.now;
    this.started = this.nowMs();
    this.budgetMs = d.budgetMs ?? 240_000;
  }

  private timeLeft(): boolean { return this.nowMs() - this.started < this.budgetMs - SEND_RESERVE_MS; }
  private dayKey(): string { return lagosClock(this.now).dayKey; }
  private note(id: string, plan: string, placed?: number) { this.health[id] = { plan, at: this.now, ...(placed ? { placed } : {}) }; }

  async go(): Promise<Health> {
    const list = await listCampaigns(this.kv);
    const pending = await this.kv.get<PendingOp>(aonKeys.pending());
    for (const c of list) this.campaigns.set(c.id, c);
    this.open = pending;

    if (!list.length && !pending) return this.finish(null, null);

    this.now = await this.chain.now();
    await this.load([...this.campaigns.keys()]);

    // 1. Finish whatever the last run left half done.
    let adoptFor: string | null = null;
    if (pending) adoptFor = await this.resolvePending(pending);

    // 2. Drops the records missed (a batch whose run died before it could store the hash).
    if (adoptFor !== null || this.now % ADOPT_EVERY_S < this.d.runEveryMin * 60) {
      const n = await this.adopt();
      if (adoptFor && n > 0 && !this.blocked) { await this.kv.del(aonKeys.pending()); this.open = null; }
      else if (adoptFor && n === 0 && pending && this.now - pending.at >= PENDING_WAIT_S) {
        this.blocked = "A batch was sent but its drops can't be found yet. Check the seeding wallet.";
      } else if (adoptFor && n === 0) this.blocked = "Waiting for the last batch to show up.";
    }

    // 3. Claimed and expired drops.
    const toReclaim = await this.settle();
    // Never start a new money transaction while an earlier one is unresolved.
    if (this.open && !this.blocked) this.blocked = "Waiting for the last transaction.";

    // 4. Can money move?
    const [celo, gBal] = await Promise.all([this.chain.celo(), this.chain.gBalance()]);
    const heldSum = [...this.totals.values()].reduce((s, t) => s + held(t), 0n);
    if (!this.blocked && gBal < heldSum) this.blocked = `The seeding wallet holds ${toG(heldSum - gBal)} G$ less than the records say.`;
    if (!this.blocked && celo < MIN_CELO_WEI) this.blocked = "The seeding wallet needs more CELO for network costs.";

    if (!this.blocked) {
      await this.reclaimAll(toReclaim);
      await this.refunds();
      await this.seedAll();
    }
    for (const c of this.campaigns.values()) if (!this.health[c.id]) this.note(c.id, this.blocked ? "stopped" : c.status);

    const finalBal = this.sentAny ? await this.chain.gBalance() : gBal;
    return this.finish(celo, finalBal);
  }

  /** Every campaign's totals, tracked drops and today's count, in one round trip. */
  private async load(ids: string[]) {
    if (!ids.length) return;
    const p = this.kv.pipeline();
    const day = this.dayKey();
    for (const id of ids) p.get(aonKeys.totals(id)).zrange(aonKeys.drops(id), 0, -1, { withScores: true }).get(aonKeys.day(id, day));
    const out = await p.exec<unknown[]>();
    ids.forEach((id, i) => {
      this.totals.set(id, fromJson(out[i * 3] as Record<string, string> | null));
      const flat = (out[i * 3 + 1] as unknown[]) ?? [];
      const rows: Tracked[] = [];
      for (let j = 0; j + 1 < flat.length; j += 2) rows.push({ id: String(flat[j]), expiry: Number(flat[j + 1]) });
      this.tracked.set(id, rows);
      this.placed.set(id, Number(out[i * 3 + 2] ?? 0) || 0);
    });
  }

  private async ensureLoaded(id: string) {
    if (!this.totals.has(id)) await this.load([id]);
  }

  // ── Pending ─────────────────────────────────────────────────────────────────

  /** Returns a campaign id when the answer depends on finding the batch's drops (adoption). */
  private async resolvePending(p: PendingOp): Promise<string | null> {
    await this.ensureLoaded(p.campaignId);
    if (p.tx) {
      const r = await this.chain.receipt(p.tx);
      if (r.status === "success") { await this.record(p, r.ids, p.tx, true); return null; }
      if (r.status === "reverted") { await this.dropPending(p, "did not go through"); return null; }
      if (this.now - p.at < PENDING_WAIT_S) { this.blocked = "Waiting for the last transaction."; return null; }
    }
    const nonce = await this.chain.nonce();
    if (nonce <= p.nonce) { await this.dropPending(p, "was never sent"); return null; }
    // The wallet sent something we have no receipt for.
    if (p.kind === "create") return p.campaignId;
    if (p.kind === "reclaim") return null; // settle() sees taken-back drops on chain and records them; clear below.
    this.blocked = `A ${p.kind === "pull" ? "budget top-up" : "refund"} may have gone out without a record. Check the seeding wallet.`;
    return null;
  }

  private async dropPending(p: PendingOp, why: string) {
    const pipe = this.kv.pipeline();
    pipe.del(aonKeys.pending());
    this.log(pipe, p.campaignId, { at: this.now, kind: "note", g: 0, tx: p.tx, text: `${p.kind} ${why}` });
    await pipe.exec();
    this.open = null;
  }

  // ── Recording ───────────────────────────────────────────────────────────────

  /** Apply a confirmed transaction to the records, in one pipelined write that also clears the pending record. */
  private async record(p: PendingOp, createdIds: string[], tx: string, recovering: boolean): Promise<void> {
    const pipe = this.kv.pipeline();
    const logs: [string, LogEntry][] = [];
    try {
      if (p.kind === "reclaim") {
        const ids = p.ids ?? [], amounts = p.amounts ?? [], cids = p.cids ?? [];
        const byC = new Map<string, { id: string; wei: bigint }[]>();
        ids.forEach((id, i) => {
          const c = cids[i] ?? p.campaignId;
          byC.set(c, [...(byC.get(c) ?? []), { id, wei: BigInt(amounts[i] ?? "0") }]);
        });
        for (const [c, rows] of byC) {
          // Only drops still tracked: an earlier run's settle() may already have recorded some.
          const still = new Set((this.tracked.get(c) ?? []).map((t) => t.id));
          const kept = rows.filter((r) => still.has(r.id));
          if (!kept.length) continue;
          const mine = kept.map((r) => r.id);
          const wei = kept.reduce((s, r) => s + r.wei, 0n);
          this.change(pipe, c, "reclaimed", wei);
          pipe.zrem(aonKeys.drops(c), ...mine);
          this.tracked.set(c, (this.tracked.get(c) ?? []).filter((t) => !mine.includes(t.id)));
          logs.push([c, { at: this.now, kind: "reclaim", g: toG(wei), tx, count: mine.length }]);
        }
      } else if (p.kind === "create") {
        if (!createdIds.length) throw new Error("a batch confirmed without drops");
        const each = BigInt(p.wei);
        // Freshly created ids are new by definition; only a recovered batch may have been adopted already.
        const known = recovering ? await this.kv.smismember(aonKeys.known(p.campaignId), createdIds) : [];
        const fresh = createdIds.filter((_, i) => !known[i]);
        if (fresh.length) {
          this.change(pipe, p.campaignId, "created", each * BigInt(fresh.length));
          pipe.sadd(aonKeys.known(p.campaignId), ...fresh);
          for (const id of fresh) pipe.zadd(aonKeys.drops(p.campaignId), { score: p.expiry ?? 0, member: id });
          this.tracked.get(p.campaignId)?.push(...fresh.map((id) => ({ id, expiry: p.expiry ?? 0 })));
          const g = toG(each) * fresh.length;
          const dk = p.dayKey ?? this.dayKey();
          pipe.incrby(aonKeys.day(p.campaignId, dk), g).expire(aonKeys.day(p.campaignId, dk), DAY_TTL_S);
          if (dk === this.dayKey()) this.placed.set(p.campaignId, (this.placed.get(p.campaignId) ?? 0) + g);
          logs.push([p.campaignId, { at: this.now, kind: "create", g, tx, count: fresh.length }]);
        }
      } else {
        const kind: EntryKind = p.kind === "pull" ? "pulled" : "refunded";
        this.change(pipe, p.campaignId, kind, BigInt(p.wei));
        logs.push([p.campaignId, { at: this.now, kind: p.kind, g: toG(BigInt(p.wei)), tx }]);
      }
    } catch (e) {
      // Records that don't add up are never written. Stop and leave the pending record for a person to check.
      this.blocked = `Records don't add up (${(e as Error).message}).`;
      return;
    }
    for (const [c, l] of logs) this.log(pipe, c, l);
    pipe.del(aonKeys.pending());
    await pipe.exec();
    this.open = null;
  }

  /** Apply one ledger movement in memory and queue the totals write. Throws before queueing if it breaks an invariant. */
  private change(pipe: ReturnType<Kv["pipeline"]>, id: string, kind: EntryKind, wei: bigint) {
    if (wei <= 0n) return;
    const t = apply(this.totals.get(id)!, kind, wei);
    this.totals.set(id, t);
    pipe.set(aonKeys.totals(id), toJson(t));
  }

  private log(pipe: ReturnType<Kv["pipeline"]>, id: string, e: LogEntry) {
    pipe.zadd(aonKeys.log(id), logMember(e)).zremrangebyscore(aonKeys.log(id), 0, this.now - LOG_KEEP_S);
  }

  /** Store the intent, send, store the hash the moment it exists, record the outcome. */
  private async send(
    op: Omit<PendingOp, "nonce" | "at" | "tx">,
    go: (sent: (tx: string) => Promise<void>) => Promise<TxResult & { ids?: string[] }>,
  ): Promise<boolean> {
    const p: PendingOp = { ...op, nonce: await this.chain.nonce(), at: this.now };
    await this.kv.set(aonKeys.pending(), p);
    this.open = p;
    this.sentAny = true;
    let res: TxResult & { ids?: string[] };
    try {
      res = await go(async (tx) => { p.tx = tx; await this.kv.set(aonKeys.pending(), p); });
    } catch (e) {
      // Sent or not, the next run's resolvePending works it out from the hash or the nonce.
      if (!p.tx && (await this.chain.nonce()) <= p.nonce) await this.dropPending(p, `failed: ${(e as Error).message.slice(0, 120)}`);
      else this.blocked = "Waiting for the last transaction.";
      return false;
    }
    if (!res.ok) { await this.dropPending(p, "did not go through"); return false; }
    await this.record(p, res.ids ?? [], res.tx, false);
    return !this.blocked;
  }

  // ── Adopt, settle, take back, refund ────────────────────────────────────────

  /** Track live drops the seeding wallet made for a campaign that the records don't know about. */
  private async adopt(): Promise<number> {
    const all = await this.d.facts.seederDrops();
    const byC = new Map<string, typeof all>();
    for (const s of all) if (s.active && this.campaigns.has(s.campaignId)) byC.set(s.campaignId, [...(byC.get(s.campaignId) ?? []), s]);
    let n = 0;
    for (const [c, drops] of byC) {
      const known = await this.kv.smismember(aonKeys.known(c), drops.map((x) => x.id));
      const fresh = drops.filter((_, i) => !known[i]);
      if (!fresh.length) continue;
      const pipe = this.kv.pipeline();
      try {
        this.change(pipe, c, "created", fresh.reduce((s, x) => s + x.amount, 0n));
      } catch (e) {
        this.blocked = `Records don't add up (${(e as Error).message}).`;
        return n;
      }
      pipe.sadd(aonKeys.known(c), ...fresh.map((x) => x.id));
      for (const x of fresh) pipe.zadd(aonKeys.drops(c), { score: x.expiry, member: x.id });
      this.tracked.get(c)?.push(...fresh.map((x) => ({ id: x.id, expiry: x.expiry })));
      this.log(pipe, c, { at: this.now, kind: "adopted", g: toG(fresh.reduce((s, x) => s + x.amount, 0n)), count: fresh.length });
      await pipe.exec();
      n += fresh.length;
    }
    return n;
  }

  /** Record claims and take-backs seen on chain; return expired drops to take back. */
  private async settle(): Promise<{ id: string; campaignId: string; amount: bigint }[]> {
    const rows: { c: string; t: Tracked }[] = [];
    for (const [c, ts] of this.tracked) for (const t of ts) rows.push({ c, t });
    if (!rows.length) {
      // A pending take-back with nothing tracked left is already fully recorded.
      await this.clearSettledReclaim();
      return [];
    }
    const onChain = await this.chain.getDrops(rows.map((r) => r.t.id));
    const pipe = this.kv.pipeline();
    let writes = 0;
    const done = new Map<string, Set<string>>();
    const expired: { id: string; campaignId: string; amount: bigint }[] = [];
    const byC = new Map<string, { claimed: bigint; reclaimed: bigint; nc: number; nr: number; ids: string[] }>();
    rows.forEach(({ c, t }, i) => {
      const d = onChain[i];
      if (!d) return;
      if (d.status === 0) {
        if (d.expiry + RECLAIM_GRACE_S <= this.now) expired.push({ id: t.id, campaignId: c, amount: d.amount });
        return;
      }
      const e = byC.get(c) ?? { claimed: 0n, reclaimed: 0n, nc: 0, nr: 0, ids: [] };
      if (d.status === 1) { e.claimed += d.amount; e.nc++; } else { e.reclaimed += d.amount; e.nr++; }
      e.ids.push(t.id);
      byC.set(c, e);
    });
    for (const [c, e] of byC) {
      try {
        this.change(pipe, c, "claimed", e.claimed);
        this.change(pipe, c, "reclaimed", e.reclaimed);
      } catch (err) {
        this.blocked = `Records don't add up (${(err as Error).message}).`;
        return [];
      }
      pipe.zrem(aonKeys.drops(c), ...e.ids);
      if (e.nc) this.log(pipe, c, { at: this.now, kind: "claimed", g: toG(e.claimed), count: e.nc });
      if (e.nr) this.log(pipe, c, { at: this.now, kind: "reclaim", g: toG(e.reclaimed), count: e.nr });
      done.set(c, new Set(e.ids));
      writes++;
    }
    if (writes) await pipe.exec();
    for (const [c, ids] of done) this.tracked.set(c, (this.tracked.get(c) ?? []).filter((t) => !ids.has(t.id)));
    await this.clearSettledReclaim();
    return expired;
  }

  /** A take-back sent without a stored receipt is fully recorded once none of its drops are still tracked. */
  private async clearSettledReclaim() {
    const p = this.open;
    if (!p || p.kind !== "reclaim" || p.tx && this.blocked) return;
    const still = new Set([...this.tracked.values()].flat().map((t) => t.id));
    if (!(p.ids ?? []).some((id) => still.has(id))) await this.dropPending(p, "recorded from the chain");
  }

  private async reclaimAll(list: { id: string; campaignId: string; amount: bigint }[]) {
    for (let i = 0; i < list.length && !this.blocked && this.timeLeft(); i += RECLAIM_MAX) {
      const chunk = list.slice(i, i + RECLAIM_MAX);
      await this.send(
        { kind: "reclaim", campaignId: chunk[0].campaignId, wei: String(chunk.reduce((s, x) => s + x.amount, 0n)),
          ids: chunk.map((x) => x.id), amounts: chunk.map((x) => String(x.amount)), cids: chunk.map((x) => x.campaignId) },
        (sent) => this.chain.reclaim(chunk.map((x) => x.id), sent),
      );
    }
  }

  /** A withdrawn campaign gets back whatever the seeding wallet holds for it, including drops taken back later. */
  private async refunds() {
    for (const c of this.campaigns.values()) {
      if (this.blocked || !this.timeLeft()) return;
      if (c.status !== "ended" && c.status !== "rejected") continue;
      const h = held(this.totals.get(c.id)!);
      if (h <= 0n) continue;
      const ok = await this.send({ kind: "refund", campaignId: c.id, wei: String(h) }, (sent) => this.chain.refund(c.sponsor, h, sent));
      if (ok) this.note(c.id, "refunded");
    }
  }

  // ── Placing drops ───────────────────────────────────────────────────────────

  private planFor(c: AonCampaign, allowanceG: number, balanceG: number): Plan {
    const t = this.totals.get(c.id)!;
    return planRun({
      cfg: c, nowS: this.now, runEveryMin: this.d.runEveryMin,
      placedTodayG: this.placed.get(c.id) ?? 0,
      liveCount: this.tracked.get(c.id)?.length ?? 0,
      committedG: toG(committed(t)), heldG: toG(held(t)),
      allowanceG, sponsorBalanceG: balanceG, rand: this.rand(),
    });
  }

  private async seedAll() {
    const active = [...this.campaigns.values()].filter((c) => c.status === "active");
    if (!active.length) return;
    // Rotate who goes first so a slow run never starves the same campaign.
    const shift = Math.floor(this.now / (this.d.runEveryMin * 60)) % active.length;
    const order = [...active.slice(shift), ...active.slice(0, shift)];

    // First pass without sponsor reads: most runs end here (outside hours, on pace, map full).
    const due = order.filter((c) => {
      const p = this.planFor(c, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
      if (p.kind === "skip") this.note(c.id, p.reason);
      return p.kind === "seed";
    });
    if (!due.length) return;

    const funds = await this.chain.funds([...new Set(due.map((c) => c.sponsor))]);
    const [liveAll, candidates, cells] = await Promise.all([
      this.d.facts.liveDrops(), this.d.facts.candidates(), this.d.facts.cellStatus(),
    ]);
    const live = [...liveAll];

    for (const c of due) {
      if (this.blocked || !this.timeLeft()) { this.note(c.id, this.blocked ? "stopped" : "next run"); continue; }
      const f = funds.get(c.sponsor) ?? { balance: 0n, allowance: 0n };
      const plan = this.planFor(c, toG(f.allowance), toG(f.balance));
      if (plan.kind === "skip") { this.note(c.id, plan.reason); continue; }

      const areas = c.areas.map(resolveArea).filter((a): a is Area => !!a);
      const picks = pickSpots({ areas, candidates, live, cellStatus: cells, count: Math.min(plan.count, BATCH_MAX), rand: this.rand });
      if (!picks.length) { this.note(c.id, "no-spots"); continue; }

      const each = toWei(plan.sizeG);
      const need = each * BigInt(picks.length);
      const t = this.totals.get(c.id)!;
      const h = held(t);
      // Each pull is its own transaction, so take the rest of today's limit at once (still the
      // sponsor's: refunded on withdraw), bounded by the budget left and what they approved.
      const restTodayG = Math.max(0, c.dailyCapG - (this.placed.get(c.id) ?? 0));
      const budgetLeftG = Math.max(0, c.totalBudgetG - toG(committed(t)));
      const want = need > toWei(Math.min(restTodayG, budgetLeftG)) ? need : toWei(Math.min(restTodayG, budgetLeftG));
      const reach = h + (f.allowance < f.balance ? f.allowance : f.balance);
      const short = (want < reach ? want : reach) - h;
      if (need > h && short > 0n) {
        const ok = await this.send({ kind: "pull", campaignId: c.id, wei: String(short) }, (sent) => this.chain.pull(c.sponsor, short, sent));
        if (!ok) { this.note(c.id, this.blocked ? "stopped" : "no-funds"); continue; }
        // One approval covers all of a sponsor's campaigns: spend it down for the rest of this run.
        funds.set(c.sponsor, { balance: f.balance - short, allowance: f.allowance - short });
      }
      if (!this.prepared) { await this.chain.prepare(); this.prepared = true; }

      // One clue per transaction, so one batch per area.
      const groups = new Map<string, Pick[]>();
      for (const p of picks) groups.set(p.area, [...(groups.get(p.area) ?? []), p]);
      let placed = 0;
      for (const [label, group] of groups) {
        if (this.blocked || !this.timeLeft()) break;
        const expiry = this.now + c.dropHours * 3600;
        const hint = batchHint(c.id, label);
        const ok = await this.send(
          { kind: "create", campaignId: c.id, wei: String(each), expiry, dayKey: this.dayKey() },
          (sent) => this.chain.createMany(group.map(({ lat, lng }) => ({ lat, lng })), each, expiry, hint, sent),
        );
        if (ok) { placed += group.length; live.push(...group); }
      }
      this.note(c.id, placed ? "seed" : this.blocked ? "stopped" : "send-failed", placed);
    }
  }

  // ── Health ─────────────────────────────────────────────────────────────────

  private async finish(celo: bigint | null, gBal: bigint | null): Promise<Health> {
    const heldSum = [...this.totals.values()].reduce((s, t) => s + held(t), 0n);
    const h: Health = {
      at: this.now || Math.floor(this.nowMs() / 1000),
      seeder: this.chain.seeder,
      ready: !this.blocked,
      ...(this.blocked ? { blocked: this.blocked } : {}),
      celoWei: String(celo ?? 0n),
      gBalanceWei: String(gBal ?? 0n),
      heldSumWei: String(heldSum),
      campaigns: this.health,
    };
    await this.kv.set(aonKeys.health(), h);
    return h;
  }
}
