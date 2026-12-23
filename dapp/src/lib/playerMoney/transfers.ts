// G$ transfers in or out of a set of wallets, read straight from the chain, and
// as few of them as possible. SERVER ONLY.
//
// The node answers at most 5,000 blocks (about 80 minutes) per question, so the
// cost of a check is how far back it reads. Whatever has been read is kept
// (`growSpan`), and the next check only asks for the blocks it hasn't seen.
// All or nothing: a question that fails is asked again, and if it still fails
// the whole read throws. A trail with holes would accuse honest players.
// (Checked Dec 2026: other free nodes answer longer ranges but silently skip
// transfers. Don't switch without comparing the counts.)

import { publicClient } from "@/lib/publicClient";
import { G_TOKEN_ADDRESS } from "@/lib/contracts";

const NODE = "https://forno.celo.org";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const RANGE = 5_000;
const BATCH = 10;
const PARALLEL = 16;
const TRIES = 4;

export interface RawTransfer { tx: string; logIndex: number; block: number; ts: number; from: string; to: string; wei: bigint }
interface Log { transactionHash: string; logIndex: string; blockNumber: string; topics: string[]; data: string }
interface Call { jsonrpc: "2.0"; id: number; method: string; params: unknown[] }
interface Reply { id: number; result?: Log[]; error?: unknown }

const hex = (n: number) => `0x${n.toString(16)}`;
const topic = (a: string) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
const addr = (t: string) => `0x${t.slice(26).toLowerCase()}`;

/** [from, to] block ranges covering from..to, newest first, no gaps or overlaps. */
export function ranges(from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  for (let end = to; end >= from; end -= RANGE) out.push([Math.max(from, end - RANGE + 1), end]);
  return out;
}

async function askAll(calls: Call[], send: (b: Call[]) => Promise<Reply[]>): Promise<Log[]> {
  const logs: Log[] = [];
  let left = calls;
  for (let attempt = 0; attempt < TRIES && left.length; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 400 * attempt));
    const batches: Call[][] = [];
    for (let i = 0; i < left.length; i += BATCH) batches.push(left.slice(i, i + BATCH));
    const failed: Call[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(PARALLEL, batches.length) }, async () => {
      while (next < batches.length) {
        const b = batches[next++];
        try {
          const got = new Map((await send(b)).map((r) => [r.id, r]));
          for (const c of b) { const r = got.get(c.id); if (Array.isArray(r?.result)) logs.push(...r.result); else failed.push(c); }
        } catch { failed.push(...b); }
      }
    }));
    left = failed;
  }
  if (left.length) throw new Error(`G$ history incomplete: ${left.length} reads failed`);
  return logs;
}

async function post(b: Call[]): Promise<Reply[]> {
  const r = await fetch(NODE, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b), signal: AbortSignal.timeout(12_000), cache: "no-store" });
  if (!r.ok) throw new Error(`node ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error("node refused the batch");
  return j;
}

export interface Head { number: number; ts: number }

/** The newest block to read up to: a few back, so every node behind the balancer has it. */
export async function readHead(): Promise<Head> {
  const b = await publicClient.getBlock();
  return { number: Number(b.number) - 5, ts: Number(b.timestamp) - 5 };
}

/** Celo makes exactly one block a second, so times and blocks convert without a read. */
export const blockAt = (head: Head, ts: number) => Math.max(0, head.number - (head.ts - ts));

export async function readTransfers(
  wallets: string[], from: number, to: number, side: "both" | "out", head: Head, send: typeof post = post,
): Promise<RawTransfer[]> {
  if (!wallets.length || from > to) return [];
  const who = wallets.map(topic);
  const calls: Call[] = [];
  for (const topics of side === "out" ? [[TRANSFER, who]] : [[TRANSFER, who], [TRANSFER, null, who]])
    for (const [a, b] of ranges(from, to))
      calls.push({ jsonrpc: "2.0", id: calls.length, method: "eth_getLogs", params: [{ address: G_TOKEN_ADDRESS, topics, fromBlock: hex(a), toBlock: hex(b) }] });
  return (await askAll(calls, send)).map((l) => {
    const block = Number(l.blockNumber);
    return {
      tx: l.transactionHash.toLowerCase(), logIndex: Number(l.logIndex), block, ts: head.ts - (head.number - block),
      from: addr(l.topics[1]), to: addr(l.topics[2]), wei: BigInt(l.data),
    };
  });
}

// ── What has been read already ───────────────────────────────────────────────

/** Every transfer of `wallets` between two blocks, as saved (amounts as text: JSON has no bigint). */
export interface Span { wallets: string[]; from: number; to: number; rows: (Omit<RawTransfer, "wei"> & { wei: string })[] }

/**
 * The span from `from` up to now: what was saved, plus only the blocks missing
 * at either end. A saved span for other wallets, or one that ended
 * before `from`, is left behind.
 */
export async function growSpan(
  saved: Span | null, wallets: string[], from: number, head: Head,
  read: (from: number, to: number) => Promise<RawTransfer[]>,
): Promise<Span> {
  const want = [...new Set(wallets.map((w) => w.toLowerCase()))].sort();
  const keep = saved && saved.wallets.join() === want.join() && from <= saved.to + 1 ? saved : null;
  const [older, newer] = keep
    ? await Promise.all([read(from, keep.from - 1), read(keep.to + 1, head.number)])
    : [await read(from, head.number), []];
  const rows = new Map<string, Span["rows"][number]>();   // a move between two of their own wallets matches both sides
  for (const r of keep?.rows ?? []) rows.set(`${r.tx}:${r.logIndex}`, r);
  for (const r of [...older, ...newer]) rows.set(`${r.tx}:${r.logIndex}`, { ...r, wei: r.wei.toString() });
  return {
    wallets: want,
    from: keep ? Math.min(from, keep.from) : from,
    to: Math.max(keep?.to ?? 0, head.number),
    rows: [...rows.values()].sort((a, b) => a.block - b.block || a.logIndex - b.logIndex),
  };
}
