import { describe, expect, it } from "vitest";
import type { Redis } from "@upstash/redis";
import { COMP_DEFAULT, type CompConfig } from "./competition";
import type { ScoreBoard, ScoreEntry } from "./competitionV2";
import {
  ARCHIVE_GRACE_SEC, FINAL_KEY, FINALS_INDEX, archiveDue, archiveIfDue, buildFinalBoard, latestPastBoard, rootsOf,
} from "./compArchive";

const cfg: CompConfig = { ...COMP_DEFAULT, id: "race-1", startsAt: 1_000, endsAt: 2_000, tiers: [100, 50] };

const entry = (root: string, score: number, extra: Partial<ScoreEntry> = {}): ScoreEntry => ({
  root, reach: score, reachPts: score, bigReach: 0, claims: 0, claimPts: 0, refs: 0, depth: 0, depthFresh: 0,
  downline: 0, base: score, score, circleCut: 0, dropsClaimed: score, gDropped: score * 100, lastAt: 1_500,
  claimers: [], ...extra,
});
const board: ScoreBoard = {
  entries: [
    entry("0xa", 9, { aliases: ["0xa2"], claimers: [{ root: "0xc", referred: true, gG: 200, big: false }] }),
    entry("0xb", 5),
    entry("0xd", 1),
  ],
  stats: { gCirculated: 1500, drops: 4, claims: 3, referredUsers: 1 },
};

/** Just enough of Upstash for the archive: get/set(nx)/exists/zadd/zrange. */
function fakeRedis() {
  const kv = new Map<string, unknown>();
  const z = new Map<string, number>();
  const calls = { set: 0 };
  const r = {
    async get(k: string) { return kv.get(k) ?? null; },
    async set(k: string, v: unknown, o?: { nx?: boolean }) {
      calls.set++;
      if (o?.nx && kv.has(k)) return null;
      kv.set(k, v); return "OK";
    },
    async exists(k: string) { return kv.has(k) ? 1 : 0; },
    async mget(...ks: string[]) { return ks.map(() => null); },
    async zadd(_k: string, m: { score: number; member: string }) { z.set(m.member, m.score); return 1; },
    async zrange(_k: string, _a: number, _b: number, o?: { rev?: boolean }) {
      const ids = [...z.entries()].sort((x, y) => x[1] - y[1]).map(([id]) => id);
      return o?.rev ? ids.reverse() : ids;
    },
  };
  return { redis: r as unknown as Redis, kv, z, calls };
}

describe("compArchive", () => {
  it("a race is final only a couple of minutes after it closes", () => {
    expect(archiveDue(cfg, 1_999)).toBe(false);
    expect(archiveDue(cfg, 2_000)).toBe(false);
    expect(archiveDue(cfg, 2_000 + ARCHIVE_GRACE_SEC - 1)).toBe(false);
    expect(archiveDue(cfg, 2_000 + ARCHIVE_GRACE_SEC)).toBe(true);
  });

  it("keeps ranks, prizes, names (newer identity first) and the race's own settings", () => {
    const names = new Map([["0xa", "old"], ["0xa2", "new"], ["0xb", null], ["0xc", "cee"]]);
    const fb = buildFinalBoard(cfg, board, names, 2_500);
    expect(fb).toMatchObject({ id: "race-1", startsAt: 1_000, endsAt: 2_000, tiers: [100, 50], savedAt: 2_500 });
    expect(fb.participants.map((p) => [p.root, p.rank, p.prizeG, p.username])).toEqual([
      ["0xa", 1, 100, "new"], ["0xb", 2, 50, null], ["0xd", 3, 0, null],
    ]);
    expect(fb.participants[0].claimers).toEqual([{ root: "0xc", username: "cee", referred: true, gG: 200, big: false }]);
    expect(rootsOf(board).sort()).toEqual(["0xa", "0xa2", "0xb", "0xc", "0xd"]);
  });

  it("saves nothing while the race is running", async () => {
    const { redis, kv } = fakeRedis();
    expect(await archiveIfDue(redis, cfg, 2_050, { board })).toBe(false);
    expect(kv.size).toBe(0);
  });

  it("saves once after the close and never overwrites", async () => {
    const { redis, kv, z } = fakeRedis();
    const now = 2_000 + ARCHIVE_GRACE_SEC;
    expect(await archiveIfDue(redis, cfg, now, { board })).toBe(true);
    const saved = kv.get(FINAL_KEY("race-1")) as { participants: unknown[]; savedAt: number };
    expect(saved.participants).toHaveLength(3);
    expect(z.get("race-1")).toBe(2_000);
    // A later, different board for the same race doesn't replace the saved one.
    const other = { ...board, entries: board.entries.slice(0, 1) };
    await archiveIfDue(redis, { ...cfg }, now + 999, { board: other });
    expect((kv.get(FINAL_KEY("race-1")) as { participants: unknown[] }).participants).toHaveLength(3);
    expect(kv.has(FINALS_INDEX)).toBe(false); // the index lives in the sorted set, not the key space
  });

  it("the past board is the newest saved race that isn't the current one", async () => {
    const { redis } = fakeRedis();
    const r1 = { ...cfg, id: "race-a", endsAt: 2_000 };
    const r2 = { ...cfg, id: "race-b", startsAt: 3_000, endsAt: 4_000 };
    expect(await latestPastBoard(redis, "race-b")).toBeNull();
    await archiveIfDue(redis, r1, 9_000, { board });
    await archiveIfDue(redis, r2, 9_000, { board });
    expect((await latestPastBoard(redis, "race-b"))?.id).toBe("race-a");
    expect((await latestPastBoard(redis, "race-c"))?.id).toBe("race-b");
  });
});
