import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const z = new Map<string, Map<string, number>>(), h = new Map<string, Record<string, number>>();
let limited = false;
let trips = 0;
const run: Record<string, (...a: never[]) => unknown> = {
  zadd: (k: string, a: { nx?: boolean; score: number; member: string }, b?: { score: number; member: string }) => {
    const e = b ?? a, m = z.get(k) ?? new Map<string, number>();
    z.set(k, m); if (!(b && a.nx && m.has(e.member))) m.set(e.member, e.score);
  },
  zrange: (k: string) => [...(z.get(k) ?? [])].flat(),
  hincrby: (k: string, f: string, n: number) => { const o = h.get(k) ?? {}; h.set(k, o); o[f] = (o[f] ?? 0) + n; },
  hgetall: (k: string) => h.get(k) ?? null,
  expire: () => 1,
};
const redis = {
  pipeline() {
    const q: (() => unknown)[] = [];
    const p = new Proxy({}, { get: (_t, name: string) => name === "exec"
      ? async () => { trips++; return q.map((f) => f()); }
      : (...a: never[]) => { q.push(() => run[name](...a)); return p; } }) as never;
    return p;
  },
};
vi.mock("@/lib/redis", async (o) => ({ ...(await o<typeof import("@/lib/redis")>()), getRedis: () => redis }));
vi.mock("@/lib/referralRateLimit", () => ({ overLimit: async () => limited }));
import { POST } from "./route";
import { loadPartnerData } from "@/lib/partnerStore";

const post = async (b: unknown) => (await POST(new NextRequest("http://x/api/partner/seen", { method: "POST", body: typeof b === "string" ? b : JSON.stringify(b) }))).status;
const W = `0x${"Ab".repeat(20)}`;
beforeEach(() => { z.clear(); h.clear(); trips = 0; limited = false; });

describe("POST /api/partner/seen", () => {
  it("saves a wallet once per partner and way in, and reads it back", async () => {
    expect(await post({ partner: "goodbuild", via: "door", address: W })).toBe(204);
    await post({ partner: "goodbuild", via: "door", address: W });
    await post({ partner: "goodcash", via: "link", address: W });
    const { seen } = await loadPartnerData(redis as never, ["goodbuild"], 1_798_900_000);
    expect(trips).toBe(4); // one round trip per note, one to read everything
    expect(seen.map((s) => [s.partner, s.via, s.address])).toEqual([["goodbuild", "door", W.toLowerCase()], ["goodcash", "link", W.toLowerCase()]]);
  });
  it("counts steps per partner", async () => {
    await post({ partner: "goodbuild", step: "tapped" }); await post({ partner: "goodbuild", step: "tapped" });
    const { steps: s } = await loadPartnerData(redis as never, ["goodbuild", "goodcash"], Math.floor(Date.now() / 1000));
    expect([s.goodbuild.tapped, s.goodcash.tapped]).toEqual([2, 0]);
  });
  it("refuses anything else, and saves nothing", async () => {
    for (const b of [{ partner: "nope", step: "tapped" }, { partner: "goodbuild", step: "hack" }, { partner: "goodbuild", via: "door", address: "0x1" }, { partner: "goodbuild" }, "junk", "null"]) expect(await post(b)).toBe(400);
    expect(await post("x".repeat(301))).toBe(413);
    limited = true;
    expect(await post({ partner: "goodbuild", step: "tapped" })).toBe(429);
    expect(z.size + h.size).toBe(0);
  });
});
