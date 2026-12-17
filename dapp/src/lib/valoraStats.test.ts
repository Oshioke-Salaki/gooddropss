import { describe, it, expect } from "vitest";
import type { Drop } from "@/types";
import { ngDay, sumSteps, valoraReport } from "./valoraStats";
import { pairedWithValora } from "./valora";

const NOW = 1_797_500_000, DAY = 86_400;
const A = `0x${"a".repeat(40)}`, A2 = `0x${"b".repeat(40)}`, C = `0x${"c".repeat(40)}`, X = `0x${"d".repeat(40)}`;
const ZERO = `0x${"0".repeat(40)}`;
let id = 0n;
const drop = (o: Partial<Drop>): Drop => ({
  id: ++id, dropper: X, claimer: ZERO, amount: 50n * 10n ** 18n, createdAt: NOW - 100, claimedAt: 0, expiry: NOW + DAY, status: 0, lat: 0, lng: 0, hint: "", ...o,
} as Drop);
const seen = (address: string, ago = 0) => ({ address, first: NOW - ago, last: NOW - ago });
const run = (o: Partial<Parameters<typeof valoraReport>[0]>) =>
  valoraReport({ wallets: [], others: [], drops: [], roots: new Map(), now: NOW, ...o });

describe("valoraReport", () => {
  it("counts only drops hidden or found with a Valora wallet", () => {
    const r = run({
      wallets: [seen(A)],
      drops: [
        drop({ dropper: A as `0x${string}` }),
        drop({ claimer: A.toUpperCase().replace("0X", "0x") as `0x${string}`, status: 1, claimedAt: NOW - 50 }),
        drop({ status: 1, claimer: C as `0x${string}`, claimedAt: NOW - 50 }),
      ],
    });
    expect(r).toMatchObject({ people: 1, played: 1, hidden: 1, hiddenG: 50, found: 1, foundG: 50 });
    expect(r.recentHidden[0].state).toBe("live");
    expect(r.days.at(-1)).toEqual({ day: ngDay(NOW), hidden: 1, found: 1 });
  });

  it("counts one person with two Valora wallets once", () => {
    const r = run({ wallets: [seen(A, 10 * DAY), seen(A2, DAY)], roots: new Map([[A2, A]]), drops: [drop({ dropper: A2 as `0x${string}` })] });
    expect(r).toMatchObject({ people: 1, active7d: 1, new7d: 0, hidden: 1 });
    expect(r.list[0].wallet).toBe(A2);
  });

  it("keeps email sign-ins apart, and drops those who also use their Valora wallet", () => {
    const r = run({ wallets: [seen(A)], others: [seen(A2), seen(C)], roots: new Map([[A2, A]]) });
    expect(r).toMatchObject({ people: 1, otherSignIns: 1 });
  });

  it("is empty, not broken, with nobody recorded", () => {
    const r = run({ drops: [drop({})] });
    expect(r).toMatchObject({ since: null, people: 0, hidden: 0, found: 0 });
    expect(r.days).toHaveLength(14);
  });

  it("starts a new day at midnight in Nigeria", () => {
    expect(ngDay(Date.parse("2026-12-17T23:30:00Z") / 1000)).toBe("2026-12-18");
  });

  it("says what happened to each hidden drop", () => {
    const mk = (o: Partial<Drop>) => drop({ dropper: A as `0x${string}`, ...o });
    const r = run({ wallets: [seen(A)], drops: [mk({ createdAt: 3, expiry: NOW - 1 }), mk({ createdAt: 2, status: 2 }), mk({ createdAt: 1, status: 1 })] });
    expect(r.recentHidden.map((d) => d.state)).toEqual(["expired", "taken back", "found"]);
  });
});

describe("sumSteps", () => {
  it("adds days, missing days and string counts", () => {
    expect(sumSteps([{ opened: "3", started: 1 }, null, { opened: 2, junk: 9 }])).toMatchObject({ opened: 5, started: 1, connected: 0 });
  });
});

describe("pairedWithValora", () => {
  const wc = (name?: string, id = "walletConnect") => ({ id, getProvider: async () => ({ session: { peer: { metadata: { name } } } }) });
  it("trusts only a WalletConnect wallet that names itself Valora", async () => {
    expect(await pairedWithValora(wc("Valora"))).toBe(true);
    expect(await pairedWithValora(wc("MetaMask"))).toBe(false);
    expect(await pairedWithValora(wc())).toBe(false);
    expect(await pairedWithValora(wc("Valora", "injected"))).toBe(false);
    expect(await pairedWithValora(undefined)).toBe(false);
    expect(await pairedWithValora({ id: "walletConnect", getProvider: async () => { throw new Error("x"); } })).toBe(false);
  });
});
