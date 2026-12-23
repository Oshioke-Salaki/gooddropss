import { describe, expect, it } from "vitest";
import type { PaidRecord } from "@/lib/goodcashServer";
import type { TopUpRecord } from "@/lib/topupServer";
import { cashOutsWithout, topUpsWithout } from "./ownerPrivacy";

const OWNER = "0xB2914810724FE2Fb871960eB200Dea427854b1C7", P1 = `0x${"1".repeat(40)}`, P2 = `0x${"2".repeat(40)}`;
const out = (id: string, wallet: string, root: string, amountG: string, naira: number) => ({ id, wallet, root, amountG, naira, nairaPerDollar: 1500, txHash: null, paidAt: "2026-12-20" }) as PaidRecord;
const add = (id: string, wallet: string, amountNaira: number) => ({ id, wallet, amountNaira }) as TopUpRecord;

describe("money in & out without the owner", () => {
  it("12 million with 5 million of the owner's shows 7 million and none of the owner's rows", () => {
    const rows = [out("1", OWNER, OWNER, "3000000", 300), out("2", P1, P1, "4000000", 400), out("3", OWNER.toLowerCase(), P2, "1500000", 150), out("4", P2, P2, "3000000", 300), out("5", P2, OWNER.toLowerCase(), "500000", 50)];
    const r = cashOutsWithout({ count: 5, g: 12_000_000, naira: 1200, people: 3, recent: rows }, 50);
    expect(r).toMatchObject({ count: 2, g: 7_000_000, naira: 700, people: 2 });
    expect(r.recent.map((x) => x.id)).toEqual(["2", "4"]);
  });
  it("money added works the same way, and the list can be shorter than the total", () => {
    const r = topUpsWithout({ count: 3, naira: 80, people: 2, recent: [add("1", OWNER, 40), add("2", P1, 10), add("3", P1, 30)] }, 1);
    expect(r).toMatchObject({ count: 2, naira: 40, people: 1 });
    expect(r.recent.map((x) => x.id)).toEqual(["2"]);
  });
});
