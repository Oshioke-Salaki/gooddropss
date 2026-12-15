// A simulated G$ token and GoodDrops contract for engine tests. Follows the
// contract's rules where they matter: batch size, expiry window, hint length,
// only the dropper takes back, only after expiry, all-or-nothing. Failures can
// be injected at each point a real run can die. Test-only.

import type { Chain, ChainDrop, Sent, TxResult } from "@/lib/alwaysOn/chain";
import type { SeederDrop } from "@/lib/alwaysOn/engine";

type Op = "pull" | "refund" | "create" | "reclaim";
/**
 * revert      mined but failed: nonce used, nothing moved
 * unsent      threw before anything went out
 * diedAfter   went through, hash reported, then the run died
 * diedBefore  went through, but the run died before reporting the hash
 * stuck       sent and hash reported, never mined (receipt unknown)
 */
export type Fault = "revert" | "unsent" | "diedAfter" | "diedBefore" | "stuck";

interface D extends ChainDrop { lat: number; lng: number; hint: string }

export class FakeChain implements Chain {
  seeder = "0x5eed000000000000000000000000000000000001";
  contract = "0xdddd000000000000000000000000000000000002";
  t = 0;
  n = 0;
  celoWei = 10n * 10n ** 18n;
  bal = new Map<string, bigint>();
  /** owner -> what the seeding wallet may pull */
  allow = new Map<string, bigint>();
  approved = false;
  drops = new Map<string, D>();
  nextId = 1;
  txs = new Map<string, { status: "success" | "reverted"; ids: string[] }>();
  /** Sent but not mined yet: runs when the test calls mine(). */
  stuck = new Map<string, () => string[]>();
  /** Every chain call by name, so tests can assert what a run touched. */
  calls: string[] = [];
  faults: Partial<Record<Op, Fault>> = {};

  // ── helpers for tests ──
  give(addr: string, wei: bigint) { this.bal.set(addr, (this.bal.get(addr) ?? 0n) + wei); }
  g(addr: string) { return this.bal.get(addr) ?? 0n; }
  locked() { let s = 0n; for (const d of this.drops.values()) if (d.status === 0) s += d.amount; return s; }
  claim(id: string, by = "0xc1a1") {
    const d = this.drops.get(id)!;
    if (d.status !== 0 || d.expiry <= this.t) throw new Error("not claimable");
    d.status = 1; this.move(this.contract, by, d.amount);
  }
  /** Mine a stuck transaction. */
  mine(tx: string) {
    const f = this.stuck.get(tx)!; this.stuck.delete(tx);
    let ids: string[] = [], ok = true;
    try { ids = f(); } catch { ok = false; }
    this.txs.set(tx, { status: ok ? "success" : "reverted", ids });
  }
  seederDrops(): SeederDrop[] {
    const out: SeederDrop[] = [];
    for (const [id, d] of this.drops) {
      if (d.dropper !== this.seeder) continue;
      const k = /^\[P:\]\[K:([A-Za-z0-9_-]+)\.(\d+)\]/.exec(d.hint);
      if (k) { out.push({ id, campaignId: `cb-${k[1]}`, amount: d.amount, expiry: d.expiry, active: d.status === 0, ref: `${k[1]}.${k[2]}` }); continue; }
      const m = /^\[C:([^\]]+)\]/.exec(d.hint);
      if (m) out.push({ id, campaignId: m[1], amount: d.amount, expiry: d.expiry, active: d.status === 0 });
    }
    return out;
  }

  // ── Chain ──
  async now() { this.calls.push("now"); return this.t; }
  async nonce() { this.calls.push("nonce"); return this.n; }
  async celo() { this.calls.push("celo"); return this.celoWei; }
  async gBalance() { this.calls.push("gBalance"); return this.g(this.seeder); }
  async funds(owners: string[]) {
    this.calls.push("funds");
    return new Map(owners.map((o) => [o, { balance: this.g(o), allowance: this.allow.get(o) ?? 0n }]));
  }
  async prepare() { this.calls.push("prepare"); if (!this.approved) { this.n++; this.approved = true; } }

  private move(from: string, to: string, wei: bigint) {
    if (this.g(from) < wei) throw new Error("balance");
    this.bal.set(from, this.g(from) - wei);
    this.give(to, wei);
  }

  /** Runs `effect` as one transaction under the injected fault for `op`. */
  private async tx(op: Op, sent: Sent, effect: () => string[]): Promise<TxResult & { ids: string[] }> {
    this.calls.push(op);
    const f = this.faults[op];
    delete this.faults[op];
    if (f === "unsent") throw new Error("network down");
    const hash = `0x${op}${this.n}`;
    this.n++;
    if (f === "stuck") {
      this.stuck.set(hash, effect);
      await sent(hash);
      throw new Error("run died waiting");
    }
    let ids: string[] = [];
    let ok = f !== "revert";
    if (ok) { try { ids = effect(); } catch { ok = false; } }
    this.txs.set(hash, { status: ok ? "success" : "reverted", ids });
    if (f === "diedBefore") throw new Error("run died before saving the hash");
    await sent(hash);
    if (f === "diedAfter") throw new Error("run died waiting");
    return { tx: hash, ok, ids };
  }

  pull(from: string, wei: bigint, sent: Sent) {
    return this.tx("pull", sent, () => {
      const a = this.allow.get(from) ?? 0n;
      if (a < wei) throw new Error("allowance");
      this.move(from, this.seeder, wei);
      this.allow.set(from, a - wei);
      return [];
    });
  }

  refund(to: string, wei: bigint, sent: Sent) {
    return this.tx("refund", sent, () => { this.move(this.seeder, to, wei); return []; });
  }

  createMany(points: { lat: number; lng: number }[], weiEach: bigint, expiry: number, hint: string, sent: Sent) {
    return this.tx("create", sent, () => {
      if (!this.approved) throw new Error("not approved");
      if (!points.length || points.length > 20) throw new Error("InvalidBatch");
      if (weiEach < 10n ** 18n || weiEach > 500n * 10n ** 18n) throw new Error("InvalidAmount");
      if (expiry < this.t + 3600 || expiry > this.t + 30 * 86_400) throw new Error("InvalidExpiry");
      if (new TextEncoder().encode(hint).length > 200) throw new Error("HintTooLong");
      this.move(this.seeder, this.contract, weiEach * BigInt(points.length));
      return points.map((p) => {
        const id = String(this.nextId++);
        this.drops.set(id, { dropper: this.seeder, amount: weiEach, status: 0, expiry, lat: p.lat, lng: p.lng, hint });
        return id;
      });
    });
  }

  reclaim(ids: string[], sent: Sent) {
    return this.tx("reclaim", sent, () => {
      let total = 0n;
      for (const id of ids) {
        const d = this.drops.get(id);
        if (!d || d.dropper !== this.seeder || d.status !== 0 || this.t < d.expiry) throw new Error("reclaim");
      }
      for (const id of ids) { const d = this.drops.get(id)!; d.status = 2; total += d.amount; }
      this.move(this.contract, this.seeder, total);
      return [];
    });
  }

  async receipt(tx: string) {
    this.calls.push("receipt");
    const r = this.txs.get(tx);
    if (!r || this.stuck.has(tx)) return { status: "unknown" as const, ids: [] };
    return r;
  }

  async getDrops(ids: string[]) {
    this.calls.push("getDrops");
    return ids.map((id) => {
      const d = this.drops.get(id);
      return d ? { dropper: d.dropper, amount: d.amount, status: d.status, expiry: d.expiry } : null;
    });
  }
}
