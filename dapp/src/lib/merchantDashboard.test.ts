import { describe, it, expect } from "vitest";
import { buildDashboard, CHART_DAYS } from "@/lib/merchantDashboard";

const NOW = Date.UTC(2026, 11, 15, 11, 0) / 1000; // Tue 12:00 Lagos
const G = (n: number) => (BigInt(n) * 10n ** 18n).toString();
const pay = (payer: string, g: number, agoS: number, tx = Math.random().toString(36)) => ({ payer, amount: G(g), ts: NOW - agoS, tx });

describe("merchant dashboard", () => {
  it("counts people, not wallets, and splits today, 30 days and all time", () => {
    const payments = [
      pay("0xA1", 100, 60),          // today, person A
      pay("0xA2", 50, 3600),         // today, person A's other wallet
      pay("0xB", 200, 2 * 86_400),   // person B
      pay("0xC", 300, 40 * 86_400),  // person C, outside 30 days
    ];
    const d = buildDashboard({
      payments, totals: { count: 4, totalWei: BigInt(G(650)) },
      rootOf: new Map([["0xa1", "0xroota"], ["0xa2", "0xroota"]]), nowS: NOW,
    });
    expect(d).toMatchObject({
      totalG: 650, totalPayments: 4, todayG: 150, todayPayments: 2,
      monthG: 350, monthPayments: 3, customers30d: 2, repeat30d: 1,
      new7d: 2, customersAll: 3, avgSaleG: 163, capped: false,
    });
  });

  it("fills the chart with Nigeria days, zeros included", () => {
    // 23:30 UTC on Dec 14 is 00:30 on Dec 15 in Lagos: it counts as today.
    const late = { payer: "0xA", amount: G(10), ts: Date.UTC(2026, 11, 14, 23, 30) / 1000, tx: "t" };
    const d = buildDashboard({ payments: [late], totals: { count: 1, totalWei: BigInt(G(10)) }, rootOf: new Map(), nowS: NOW });
    expect(d.days).toHaveLength(CHART_DAYS);
    expect(d.days.at(-1)).toEqual({ day: "2026-12-15", g: 10, payments: 1 });
    expect(d.days[0].day).toBe("2026-12-02");
    expect(d.days.slice(0, -1).every((x) => x.g === 0)).toBe(true);
    expect(d.todayG).toBe(10);
  });

  it("says when people counts only cover the newest payments", () => {
    const d = buildDashboard({ payments: [pay("0xA", 10, 60)], totals: { count: 900, totalWei: BigInt(G(9000)) }, rootOf: new Map(), nowS: NOW });
    expect(d.capped).toBe(true);
    expect(d.new7d).toBeNull();
    expect(d.totalG).toBe(9000);
  });

  it("is empty and calm with no payments", () => {
    const d = buildDashboard({ payments: [], totals: { count: 0, totalWei: 0n }, rootOf: new Map(), nowS: NOW });
    expect(d).toMatchObject({ totalG: 0, customers30d: 0, avgSaleG: 0, new7d: 0 });
  });
});
