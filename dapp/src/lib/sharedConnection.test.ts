// Accounts claiming far apart on one connection: what's worth an admin's time.
import { beforeEach, describe, expect, it } from "vitest";
import type { Redis } from "@upstash/redis";
import { keys } from "@/lib/redis";
import { findMatches, pairKey, toWarnings, type Match } from "@/lib/sharedConnection";
import { connectionId, dismissPairs, noteClaim, readWarnings } from "@/lib/sharedConnectionStore";

const [A, B, C, D] = ["a", "b", "c", "d"].map((x) => `0x${x.repeat(40)}`);
const LAGOS = { lat: 6.52, lng: 3.38 }, IBADAN = { lat: 7.38, lng: 3.95 }, IKEJA = { lat: 6.6, lng: 3.35 };
const T = 1_798_000_000;
const none = { now: T + 60, paused: new Set<string>(), dismissed: {} };
const match = (a: string, b: string, t: number, conn = "c1"): Match => ({ a, b, conn, km: 114, mins: 5, t });

describe("one claim against the others on its connection", () => {
  it("counts another account far away and close in time", () => {
    const [m] = findMatches({ root: B, ...LAGOS, t: T }, [{ root: A, ...IBADAN, t: T - 300 }], "c1");
    expect(m).toMatchObject({ a: A, b: B, conn: "c1", mins: 5 });
    expect(m.km).toBeGreaterThan(100);
  });
  it("ignores the same account, places nearby, and claims long ago", () => {
    const me = { root: A, ...LAGOS, t: T };
    expect(findMatches(me, [{ root: A, ...IBADAN, t: T }, { root: B, ...IKEJA, t: T }, { root: C, ...IBADAN, t: T - 3601 }], "c1")).toEqual([]);
  });
  it("one match per account, the closest in time", () => {
    const ms = findMatches({ root: A, ...LAGOS, t: T }, [{ root: B, ...IBADAN, t: T - 1800 }, { root: B, ...IBADAN, t: T - 60 }], "c1");
    expect(ms.map((m) => m.mins)).toEqual([1]);
  });
});

describe("what an admin sees", () => {
  it("one sighting, however many drops, could be chance", () => {
    expect(toWarnings([match(A, B, T - 100), match(A, B, T - 50), match(A, B, T)], none)).toMatchObject([{ strong: false, sightings: 1, connections: 1 }]);
  });
  it("three separate times, or two connections, is worth a look", () => {
    expect(toWarnings([0, 1, 2].map((i) => match(A, B, T - i * 7200)), none)[0]).toMatchObject({ strong: true, sightings: 3 });
    expect(toWarnings([match(A, B, T, "c1"), match(A, B, T, "c2")], none)[0]).toMatchObject({ strong: true, connections: 2 });
  });
  it("accounts that keep matching each other are one group; a chance match doesn't join it", () => {
    const two = (x: string, y: string) => [match(x, y, T, "c1"), match(x, y, T, "c2")];
    const w = toWarnings([...two(A, B), ...two(B, C), match(C, D, T)], none);
    expect(w.map((x) => [x.strong, x.roots])).toEqual([[true, [A, B, C]], [false, [C, D]]]);
  });
  it("drops what's old, dismissed or all paused, and brings back a dismissed one that happens again", () => {
    expect(toWarnings([match(A, B, T - 31 * 86_400)], none)).toEqual([]);
    const dismissed = { [pairKey(A, B)]: T };
    expect(toWarnings([match(A, B, T)], { ...none, dismissed })).toEqual([]);
    expect(toWarnings([match(A, B, T + 1)], { ...none, dismissed })).toHaveLength(1);
    expect(toWarnings([match(A, B, T)], { ...none, paused: new Set([A, B]) })).toEqual([]);
    expect(toWarnings([match(A, B, T)], { ...none, paused: new Set([A]) })).toHaveLength(1);
  });
});

describe("where it's kept", () => {
  const lists = new Map<string, unknown[]>(); const hash = new Map<string, unknown>(); const banned = new Set<string>();
  const range = (k: string, a: number, b: number) => (lists.get(k) ?? []).slice(a, b + 1);
  const redis = {
    pipeline() {
      const out: unknown[] = [];
      const p = {
        lrange: (k: string, a: number, b: number) => { out.push(range(k, a, b)); return p; },
        // Upstash hands JSON back already parsed.
        lpush: (k: string, ...v: string[]) => { const l = [...v.map((x) => JSON.parse(x)).reverse(), ...(lists.get(k) ?? [])]; lists.set(k, l); out.push(l.length); return p; },
        ltrim: (k: string, a: number, b: number) => { lists.set(k, range(k, a, b)); out.push("OK"); return p; },
        expire: () => { out.push(1); return p; }, exec: async () => out,
      };
      return p;
    },
    lrange: async (k: string, a: number, b: number) => range(k, a, b),
    hgetall: async () => (hash.size ? Object.fromEntries(hash) : null),
    hset: async (_k: string, o: Record<string, unknown>) => { Object.entries(o).forEach(([k, v]) => hash.set(k, v)); },
    smembers: async () => [...banned],
  } as unknown as Redis;
  beforeEach(() => { lists.clear(); hash.clear(); banned.clear(); });

  it("saves a match, shows it, and hides it once dismissed", async () => {
    await noteClaim(redis, "102.89.1.1", { root: A, ...LAGOS, t: T });
    expect(await noteClaim(redis, "102.89.1.2", { root: B, ...IBADAN, t: T + 60 })).toEqual([]);
    expect(await noteClaim(redis, "102.89.1.1", { root: B.toUpperCase().replace("0X", "0x"), ...IBADAN, t: T + 60 })).toHaveLength(1);
    const { warnings } = await readWarnings(redis, T + 100);
    expect(warnings).toMatchObject([{ roots: [A, B], strong: false }]);
    await dismissPairs(redis, warnings[0].pairs, T + 100);
    expect((await readWarnings(redis, T + 200)).warnings).toEqual([]);
  });
  it("never keeps the address itself, or an exact position", async () => {
    await noteClaim(redis, "102.89.1.1", { root: A, lat: 6.524379, lng: 3.379206, t: T });
    const all = JSON.stringify([...lists]);
    expect(all).not.toContain("102.89"); expect(all).not.toContain("6.524");
    expect(lists.get(keys.connClaims(connectionId("102.89.1.1")))).toHaveLength(1);
  });
  it("one home on IPv6 is one connection", () => {
    expect(connectionId("2001:db8:1:2:aaaa::1")).toBe(connectionId("2001:db8:1:2:bbbb::9"));
    expect(connectionId("2001:db8:1:2::1")).not.toBe(connectionId("2001:db8:1:3::1"));
  });
});
