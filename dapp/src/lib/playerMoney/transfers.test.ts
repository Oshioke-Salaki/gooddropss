import { describe, expect, it, vi } from "vitest";
import { blockAt, growSpan, RANGE, ranges, readTransfers, type RawTransfer } from "./transfers";

const pad = (a: string) => `0x${"0".repeat(24)}${a.slice(2)}`;
const A = `0x${"a".repeat(40)}`, B = `0x${"b".repeat(40)}`;
const log = { transactionHash: "0xT", logIndex: "0x1", blockNumber: "0x2710", topics: ["t", pad(A), pad(B)], data: "0x64" };
const head = { number: 10_010, ts: 5_000 };

describe("reading G$ transfers", () => {
  it("covers every block once", () => {
    const r = ranges(7_656, 20_000);
    expect([r[0][1], r.at(-1)![0]]).toEqual([20_000, 7_656]);
    for (let i = 1; i < r.length; i++) expect(r[i][1]).toBe(r[i - 1][0] - 1);
    expect(Math.max(...r.map(([f, t]) => t - f + 1))).toBeLessThanOrEqual(RANGE);
    expect(ranges(5, 4)).toEqual([]);
  });
  it("works out each transfer's time from its block", async () => {
    const send = async (b: { id: number }[]) => b.map((c) => ({ id: c.id, result: [log] }));
    expect((await readTransfers([A], 9_000, 10_010, "out", head, send))[0]).toMatchObject({ from: A, to: B, wei: 100n, ts: 4_990 });
    expect(blockAt(head, 4_990)).toBe(10_000);
  });
  it("asks again when a read fails, and throws rather than show a trail with holes", async () => {
    let n = 0;
    const flaky = async (b: { id: number }[]) => b.map((c) => (n++ === 0 ? { id: c.id, error: "busy" } : { id: c.id, result: [log] }));
    expect(await readTransfers([A], 9_000, 10_010, "out", head, flaky)).toHaveLength(1);
    const dead = async (b: { id: number }[]) => b.map((c) => ({ id: c.id, error: "busy" }));
    await expect(readTransfers([A], 9_000, 10_010, "out", head, dead)).rejects.toThrow(/incomplete/);
  });
});

describe("never reading a block twice", () => {
  const at = (block: number): RawTransfer => ({ tx: `t${block}`, logIndex: 0, block, ts: block, from: A, to: B, wei: 5n });
  const reader = () => vi.fn(async (from: number, to: number) => (from > to ? [] : [at(from), at(to)]));

  it("reads only the missing ends", async () => {
    const first = await growSpan(null, [A], 100, { number: 200, ts: 0 }, reader());
    const read = reader();
    const next = await growSpan(JSON.parse(JSON.stringify(first)), [A], 50, { number: 260, ts: 0 }, read);
    expect(read.mock.calls).toEqual([[50, 99], [201, 260]]);
    expect([next.from, next.to]).toEqual([50, 260]);
    expect(next.rows.map((r) => r.block)).toEqual([50, 99, 100, 200, 201, 260]);
  });
  it("keeps the longer history when asked for less", async () => {
    const saved = await growSpan(null, [A], 100, { number: 200, ts: 0 }, reader());
    expect((await growSpan(saved, [A], 150, { number: 201, ts: 0 }, reader())).from).toBe(100);
  });
  it("doesn't fill a long gap nobody asked about", async () => {
    const saved = await growSpan(null, [A], 100, { number: 200, ts: 0 }, reader());
    const read = reader();
    await growSpan(saved, [A], 900, { number: 950, ts: 0 }, read);
    expect(read.mock.calls).toEqual([[900, 950]]);
  });
  it("starts again when the person has a new wallet", async () => {
    const saved = await growSpan(null, [A], 100, { number: 200, ts: 0 }, reader());
    const read = reader();
    await growSpan(saved, [B, A], 100, { number: 210, ts: 0 }, read);
    expect(read.mock.calls).toEqual([[100, 210]]);
  });
});
