import { describe, expect, it } from "vitest";
import type { Drop } from "@/types";
import {
  batches, isSnoozed, shouldPrompt, waitingDrops,
  EXPIRY_MARGIN_S, PROMPT_MIN_WEI, RECLAIM_BATCH, RECLAIM_MAX, SNOOZE_MS,
} from "./reclaimPrompt";

const ME = "0x00000000000000000000000000000000000000aa";
const OTHER = "0x00000000000000000000000000000000000000bb";
const NOW = 1_800_000_000;
const G = (n: number) => BigInt(n) * 10n ** 18n;

function drop(id: number, over: Partial<Drop> = {}): Drop {
  return {
    id: BigInt(id), dropper: ME as `0x${string}`, amount: G(100), claimer: "0x0000000000000000000000000000000000000000" as `0x${string}`,
    expiry: NOW - 3600, claimedAt: 0, createdAt: NOW - 86_400, status: 0, lat: 0, lng: 0, hint: "",
    ...over,
  } as Drop;
}

describe("waitingDrops", () => {
  it("keeps only this wallet's active drops that ran out", () => {
    const w = waitingDrops([
      drop(1),
      drop(2, { status: 1 }),                       // found
      drop(3, { status: 2 }),                       // already taken back
      drop(4, { expiry: NOW + 3600 }),              // still on the map
      drop(5, { dropper: OTHER as `0x${string}` }), // someone else's
      drop(6, { amount: G(250) }),
    ], ME.toUpperCase().replace("0X", "0x"), NOW);
    expect(w.ids).toEqual([1n, 6n]);
    expect(w.totalWei).toBe(G(350));
    expect(w.amounts.get("6")).toBe(G(250));
  });

  it("leaves out drops that only just ran out, so the contract never refuses the batch", () => {
    const w = waitingDrops([drop(1, { expiry: NOW - EXPIRY_MARGIN_S + 1 }), drop(2, { expiry: NOW - EXPIRY_MARGIN_S })], ME, NOW);
    expect(w.ids).toEqual([2n]);
  });

  it("counts a drop listed twice once", () => {
    const w = waitingDrops([drop(7), drop(7)], ME, NOW);
    expect(w.ids).toEqual([7n]);
    expect(w.totalWei).toBe(G(100));
  });

  it("caps how many one prompt handles", () => {
    const many = Array.from({ length: RECLAIM_MAX + 5 }, (_, i) => drop(i + 1, { amount: G(1) }));
    const w = waitingDrops(many, ME, NOW);
    expect(w.ids).toHaveLength(RECLAIM_MAX);
    expect(w.totalWei).toBe(G(RECLAIM_MAX));
  });
});

describe("batches", () => {
  it("splits into sends of the batch size", () => {
    const ids = Array.from({ length: RECLAIM_BATCH * 2 + 1 }, (_, i) => i);
    const b = batches(ids);
    expect(b.map((x) => x.length)).toEqual([RECLAIM_BATCH, RECLAIM_BATCH, 1]);
    expect(b.flat()).toEqual(ids);
    expect(batches([])).toEqual([]);
  });
});

describe("shouldPrompt and isSnoozed", () => {
  it("stays quiet below the minimum", () => {
    expect(shouldPrompt(PROMPT_MIN_WEI - 1n)).toBe(false);
    expect(shouldPrompt(PROMPT_MIN_WEI)).toBe(true);
  });

  it("snoozes for a few days after Not now", () => {
    const now = Date.now();
    expect(isSnoozed(null, now)).toBe(false);
    expect(isSnoozed("garbage", now)).toBe(false);
    expect(isSnoozed(String(now - 1000), now)).toBe(true);
    expect(isSnoozed(String(now - SNOOZE_MS - 1), now)).toBe(false);
  });
});
