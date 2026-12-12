import { describe, it, expect } from "vitest";
import { cardStats, flexPost, headline, hello, hunterNumbers, lookPost, type HunterNumbers } from "./hunterCard";

const G = (n: number) => BigInt(n) * 10n ** 18n;
const nums = (o: Partial<HunterNumbers> = {}): HunterNumbers => ({ finds: 0, foundWei: 0n, biggestWei: 0n, hidden: 0, ...o });

describe("hunter card", () => {
  it("adds up finds, the total and the biggest", () => {
    const n = hunterNumbers({ dropsClaimed: [{ amount: G(100) }, { amount: G(2000) }, { amount: G(50) }], dropsCreated: [{ amount: G(10) }] });
    expect(n).toEqual({ finds: 3, foundWei: G(2150), biggestWei: G(2000), hidden: 1 });
  });

  it("greets by username, never by address", () => {
    expect(hello("Dorinda")).toBe("Hey, I'm Dorinda.");
    expect(hello(null)).toBe("Hey, I'm a GoodDrops hunter.");
  });

  it("levels the headline up with what they've done", () => {
    expect(headline(nums())).toMatch(/joined the hunt/);
    expect(headline(nums({ hidden: 2 }))).toMatch(/hide real G\$/);
    expect(headline(nums({ finds: 1 }))).toMatch(/just found/);
    expect(headline(nums({ finds: 30 }))).toBe("30 drops found in the wild. Still hunting.");
    expect(headline(nums({ finds: 1200 }))).toBe("1,200 drops found. I don't miss.");
  });

  it("shows at most three numbers and never a zero", () => {
    expect(cardStats(nums())).toEqual([]);
    const s = cardStats(nums({ finds: 12, foundWei: G(4500), biggestWei: G(2000), hidden: 3 }));
    expect(s).toHaveLength(3);
    expect(s.map((x) => x.label)).toEqual(["drops found", "found so far", "biggest find"]);
    expect(s.every((x) => !/^0\b/.test(x.value))).toBe(true);
    // One find: its biggest is its total, so it isn't repeated.
    expect(cardStats(nums({ finds: 1, foundWei: G(50), biggestWei: G(50) })).map((x) => x.label)).toEqual(["drop found", "found so far"]);
  });

  it("tags GoodDrops, GoodDollar and Celo in every post", () => {
    for (const post of [flexPost(nums()), flexPost(nums({ hidden: 1 })), flexPost(nums({ finds: 5, foundWei: G(900) })), lookPost("Dorinda"), lookPost(null)]) {
      expect(post).toContain("@gooddropss");
      expect(post).toContain("@gooddollarorg");
      expect(post).toContain("@Celo");
    }
  });

  it("puts their numbers into the flex post", () => {
    expect(flexPost(nums({ finds: 5, foundWei: G(900) }))).toMatch(/^I've found 5 drops and 900 G\$/);
    expect(flexPost(nums({ finds: 1, foundWei: G(50) }))).toMatch(/^I've found 1 drop and 50 G\$/);
  });
});
