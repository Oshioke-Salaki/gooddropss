import { describe, it, expect, vi } from "vitest";
import { shopBadgeFacts, walletsOf } from "@/lib/badgeFacts";
import { payerEntry, recordPayment } from "@/lib/spotPaymentStore";
import { lagosDay } from "@/lib/cashback/config";
import { keys } from "@/lib/redis";
import type { Drop } from "@/types";
import type { Redis } from "@upstash/redis";

vi.mock("@/lib/cashback/server", () => ({ cashbackAfterPayment: vi.fn() }));

describe("shopBadgeFacts", () => {
  it("counts different shops and the most days at one shop", () => {
    const f = shopBadgeFacts(["s1|2026-12-01", "s1|2026-12-02", "s1|2026-12-03", "s2|2026-12-01"], new Set(), []);
    expect(f).toEqual({ paidShops: 2, bestShopDays: 3, ownedPayments: 0, ownedCustomers: 0 });
  });

  it("paying at your own shop never counts", () => {
    const f = shopBadgeFacts(["mine|2026-12-01", "mine|2026-12-02", "s2|2026-12-01"], new Set(["mine"]), []);
    expect(f.paidShops).toBe(1);
    expect(f.bestShopDays).toBe(1);
  });

  it("spot ids with a bar in them still parse; junk is skipped", () => {
    const f = shopBadgeFacts(["a|b|2026-12-01", "nobar", "|2026-12-01"], new Set(), []);
    expect(f.paidShops).toBe(1);
  });

  it("owners are judged on their best shop", () => {
    const f = shopBadgeFacts([], new Set(), [{ payments: 3, customers: 2 }, { payments: 40, customers: 12 }]);
    expect(f).toMatchObject({ ownedPayments: 40, ownedCustomers: 12 });
  });
});

describe("walletsOf", () => {
  const d = (over: Partial<Drop>) => ({ dropper: "0xD", claimer: "0x0000000000000000000000000000000000000000", ...over }) as Drop;
  it("the asked-for wallet plus every wallet from their drops, lowercased, no zero address", () => {
    const w = walletsOf("0xME", [d({ claimer: "0xC1" }), d({ claimer: "0xc1" })], [d({ dropper: "0xD1" })]);
    expect(w.sort()).toEqual(["0xc1", "0xd1", "0xme"]);
  });
  it("stays bounded", () => {
    const many = Array.from({ length: 100 }, (_, i) => d({ claimer: `0x${i}` }));
    expect(walletsOf("0xme", many, []).length).toBeLessThanOrEqual(20);
  });
});

describe("payer index", () => {
  it("one entry per shop per Nigeria day", () => {
    const t = Date.UTC(2026, 11, 14, 23, 30) / 1000; // 00:30 on the 15th in Lagos
    expect(payerEntry("s1", t)).toBe(`s1|${lagosDay(t)}`);
    expect(lagosDay(t)).toBe("2026-12-15");
  });

  it("recordPayment adds the payer index entry with the payment", async () => {
    const zadds: unknown[][] = [];
    const pipe = new Proxy({}, {
      get: (_t, name) => name === "exec" ? async () => [] : (...a: unknown[]) => { if (name === "zadd") zadds.push(a); return pipe; },
    });
    const redis = {
      set: async () => "OK",
      hsetnx: async () => 0,
      pipeline: () => pipe,
      del: async () => 1,
    } as unknown as Redis;
    const ts = Date.UTC(2026, 11, 14, 12) / 1000;
    expect(await recordPayment(redis, "s1", { payer: "0xPAYER", amount: "1000000000000000000", tx: "0xt", ts })).toBe(true);
    expect(zadds).toEqual([[keys.spotPayer("0xpayer"), { score: ts, member: "s1|2026-12-14" }]]);
  });

  it("a payment recorded twice is ignored the second time", async () => {
    const redis = { set: async () => null } as unknown as Redis;
    expect(await recordPayment(redis, "s1", { payer: "0xp", amount: "1", tx: "0xt", ts: 1 })).toBe(false);
  });
});

describe("a person's shops", () => {
  it("are read the way /api/spots stores them (a list): a set read fails on the live store", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["src/lib/badgeFacts.ts", "src/app/api/switch/holdings/route.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toMatch(/lrange(<string>)?\(keys\.spotsByOwner/);
      expect(src).not.toMatch(/smembers(<[^>]*>)?\(keys\.spotsByOwner/);
    }
  });
});
