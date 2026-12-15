import { describe, it, expect } from "vitest";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { awardBadges, limitedState } from "@/lib/badgeAward";
import { keys } from "@/lib/redis";
import type { Kv } from "@/lib/alwaysOn/store";
import type { BadgeDef } from "@/lib/badges";

const open: BadgeDef = { id: "front-row", name: "Front Row", emoji: "", description: "", rule: { type: "attended_events", n: 1 } };
const limited = (cap: number): BadgeDef => ({ id: "genesis-five", name: "Genesis Five", emoji: "", description: "", rule: { type: "first_claim" }, cap });
const kv = () => { const r = new FakeRedis(); return { r, k: r as unknown as Kv }; };

describe("awardBadges", () => {
  it("awards open badges in one go: wall and holders", async () => {
    const { r, k } = kv();
    const out = await awardBadges(k, "0xAbC", [open], 100);
    expect(out.ids).toEqual(["front-row"]);
    expect(r.zmembers(keys.badgesOf("0xabc"))).toEqual([["front-row", 100]]);
    expect(r.members(keys.badgeHolders("front-row"))).toEqual(["0xabc"]);
  });

  it("numbers Limited copies in order and stops at the cap", async () => {
    const { r, k } = kv();
    const d = limited(3);
    const serials: (number | undefined)[] = [];
    for (const who of ["0x1", "0x2", "0x3", "0x4", "0x5"]) {
      serials.push((await awardBadges(k, who, [d], 1)).serials.get(d.id));
    }
    expect(serials).toEqual([1, 2, 3, undefined, undefined]);
    expect(Number(await r.get(keys.badgeIssued(d.id)))).toBe(3);
    expect(r.members(keys.badgeHolders(d.id))).toEqual(["0x1", "0x2", "0x3"]);
  });

  it("never goes past the cap when many people qualify at once", async () => {
    const { r, k } = kv();
    const d = limited(5);
    const people = Array.from({ length: 40 }, (_, i) => `0x${i}`);
    const outs = await Promise.all(people.map((p) => awardBadges(k, p, [d], 1)));
    const got = outs.flatMap((o) => [...o.serials.values()]).sort((a, b) => a - b);
    expect(got).toEqual([1, 2, 3, 4, 5]);
    expect(r.members(keys.badgeHolders(d.id))).toHaveLength(5);
    expect(Number(await r.get(keys.badgeIssued(d.id)))).toBe(5);
  });

  it("one person loading their wall twice at once gets one copy", async () => {
    const { r, k } = kv();
    const d = limited(5);
    const outs = await Promise.all([awardBadges(k, "0xme", [d], 1), awardBadges(k, "0xme", [d], 1), awardBadges(k, "0xME", [d], 1)]);
    expect(outs.flatMap((o) => o.ids)).toEqual(["genesis-five"]);
    expect(Number(await r.get(keys.badgeIssued(d.id)))).toBe(1);
    // And again later: they already hold #1.
    expect((await awardBadges(k, "0xme", [d], 2)).ids).toEqual([]);
    expect(Number(await r.get(keys.badgeIssued(d.id)))).toBe(1);
  });

  it("frees the lock afterwards", async () => {
    const { r, k } = kv();
    await awardBadges(k, "0xme", [limited(2)], 1);
    expect(r.has(keys.badgeClaimLock("genesis-five", "0xme"))).toBe(false);
  });

  it("limitedState reads copies out and this person's number", async () => {
    const { k } = kv();
    const d = limited(5);
    await awardBadges(k, "0x1", [d], 1);
    await awardBadges(k, "0x2", [d], 1);
    const s = await limitedState(k, "0x2", [d.id, "never-issued"]);
    expect(s.issued.get(d.id)).toBe(2);
    expect(s.issued.get("never-issued")).toBe(0);
    expect(s.serial.get(d.id)).toBe(2);
    expect(s.serial.has("never-issued")).toBe(false);
    expect((await limitedState(k, "0x2", [])).issued.size).toBe(0);
  });
});
