import { describe, expect, it } from "vitest";
import type { Drop } from "@/types";
import { computeWrapped, yearBounds, type WrappedInput, type WrappedStats } from "@/lib/wrapped/stats";
import { cardShare, guessOptions, hasChest, hasFans, hourBand, isSlideId, momentsFor, slidesFor, summaryStats } from "@/lib/wrapped/slides";
import { parseEvent, parseFeedback, summarizeFeedback } from "@/lib/wrapped/track";
import { promptFacts } from "@/lib/wrapped/ai";
import { wrappedSeason } from "@/lib/wrapped/promo";

const ME = "0x1111111111111111111111111111111111111111";
const A = "0x2222222222222222222222222222222222222222";
const B = "0x3333333333333333333333333333333333333333";
const C = "0x4444444444444444444444444444444444444444";
const { start } = yearBounds(2026);
const DAY = 86_400;
const wei = (g: number) => BigInt(Math.round(g * 1e6)) * 10n ** 12n;
let nextId = 1n;
const drop = (p: Partial<Drop>): Drop => ({
  id: nextId++, dropper: A, claimer: ME, amount: wei(10), expiry: 0,
  createdAt: start + 10 * DAY, claimedAt: start + 10 * DAY + 600, status: 1,
  lat: 6_524_400, lng: 3_379_200, hint: "", ...p,
} as Drop);
const input = (p: Partial<WrappedInput>): WrappedInput => ({
  username: "ada", claimed: [], created: [], rootOf: (w) => w.toLowerCase(), root: ME,
  shopVisits: [], shopNames: {}, referrals: 0, badges: 0, bestStreak: 0, findsByRoot: new Map(), year: 2026, ...p,
});

describe("your people", () => {
  const s = computeWrapped(input({
    created: [
      ...[1, 2, 3].map(() => drop({ dropper: ME, claimer: B })),
      drop({ dropper: ME, claimer: C }),
      drop({ dropper: ME, claimer: "0x0000000000000000000000000000000000000000", status: 0 }), // still out
    ],
    claimed: [1, 2, 3, 4].map(() => drop({ dropper: A })),
  }));
  it("ranks who found my drops most, with a wallet for each avatar", () => {
    expect(s.hid.topFinders.map((p) => [p.wallet, p.count])).toEqual([[B, 3], [C, 1]]);
  });
  it("keeps the hider I found most from, with their wallet", () => {
    expect(s.found.topHider).toMatchObject({ wallet: A, count: 4 });
  });
  it("shows the card, and the moments card doesn't repeat the hider", () => {
    expect(hasFans(s)).toBe(true);
    expect(slidesFor(s)).toContain("fans");
    expect(momentsFor(s).some((m) => m.text.includes("favourite hider"))).toBe(false);
  });
  it("never sends another player's wallet or name to the model", () => {
    const facts = JSON.stringify(promptFacts(s));
    expect(facts).not.toContain(B);
    expect(facts).not.toContain(A);
  });
});

describe("cards you play", () => {
  const s = computeWrapped(input({
    claimed: [drop({ amount: wei(300), claimedAt: start + 5 * DAY + 3600 * 20 }), ...[1, 2, 3, 4, 5].map((i) => drop({ claimedAt: start + i * DAY + 3600 * 20 }))],
  }));
  it("opens the chest on the biggest find and says it once", () => {
    expect(hasChest(s)).toBe(true);
    expect(slidesFor(s)).toContain("chest");
    expect(momentsFor(s).some((m) => m.text === "Your biggest single find")).toBe(false);
    expect(cardShare("chest", s, "The Explorer")?.big).toBe("300 G$");
  });
  it("asks for the hour only with enough finds, before the answer", () => {
    const order = slidesFor(s);
    expect(order.indexOf("hourguess")).toBeLessThan(order.indexOf("rhythm"));
    const few = computeWrapped(input({ claimed: [drop({}), drop({})] }));
    expect(slidesFor(few)).not.toContain("hourguess");
  });
  it("splits the day into four parts", () => {
    expect([5, 11, 12, 16, 17, 21, 22, 4].map(hourBand)).toEqual(
      ["morning", "morning", "afternoon", "afternoon", "evening", "evening", "night", "night"]);
  });
  it("always offers the real count among three different answers", () => {
    for (const n of [3, 4, 9, 10, 57, 608]) {
      const o = guessOptions(n, 12345);
      expect(o).toContain(n);
      expect(new Set(o).size).toBe(3);
      expect(o.every((x) => x > 0)).toBe(true);
    }
  });
  it("knows every slide id, including the new ones", () => {
    for (const id of ["chest", "hourguess", "fans", "rate"]) expect(isSlideId(id)).toBe(true);
    expect(isSlideId("nope")).toBe(false);
  });
});

describe("summary", () => {
  it("keeps naira cashed out off the summary and gives it its own slide", () => {
    const s = computeWrapped(input({
      claimed: [drop({}), drop({}), drop({})],
      created: [drop({ dropper: ME, claimer: B })],
      cashOuts: [{ at: start + 3 * DAY, g: 100, naira: 2500 }, { at: start - DAY, g: 50, naira: 999 }],
    })) as WrappedStats;
    expect(summaryStats(s).some((x) => x.value.startsWith("₦"))).toBe(false);
    expect(slidesFor(s)).toContain("cashout");
    expect(s.cashOut.naira).toBe(2500); // last year's cash out is left out
    expect(cardShare("cashout", s, "The Collector")).toBeNull(); // never on a share image
  });
});

describe("tracking and feedback", () => {
  it("accepts only known events from a real address", () => {
    expect(parseEvent({ kind: "open", address: ME.toUpperCase().replace("0X", "0x") })).toEqual({ kind: "open", address: ME });
    expect(parseEvent({ kind: "delete", address: ME })).toBeNull();
    expect(parseEvent({ kind: "open", address: "nope" })).toBeNull();
  });
  it("keeps ratings to 1-5 and trims the words", () => {
    expect(parseFeedback({ address: ME, rating: 6 }, 1)).toBeNull();
    expect(parseFeedback({ address: ME, rating: 2.5 }, 1)).toBeNull();
    const f = parseFeedback({ address: ME, rating: "4", text: "  loved   it \n " + "x".repeat(600) }, 9)!;
    expect(f.rating).toBe(4);
    expect(f.text.startsWith("loved it x")).toBe(true);
    expect(f.text.length).toBe(400);
  });
  it("averages, counts each star and lists comments newest first", () => {
    const r = summarizeFeedback([
      { address: A, rating: 5, text: "great", at: 1 },
      { address: B, rating: 4, text: "", at: 3 },
      { address: C, rating: 3, text: "more maps", at: 2 },
    ]);
    expect(r).toMatchObject({ count: 3, average: 4, stars: [0, 0, 1, 1, 1] });
    expect(r.comments.map((c) => c.text)).toEqual(["more maps", "great"]);
    expect(summarizeFeedback([]).average).toBeNull();
  });
});

describe("season", () => {
  it("offers Wrapped from 1 December to the end of January", () => {
    expect(wrappedSeason(Date.UTC(2026, 10, 30))).toBe(false);
    expect(wrappedSeason(Date.UTC(2026, 11, 20))).toBe(true);
    expect(wrappedSeason(Date.UTC(2027, 0, 31, 23))).toBe(true);
    expect(wrappedSeason(Date.UTC(2027, 1, 1))).toBe(false);
  });
});

describe("honest travel", () => {
  const at = (lat: number, lng: number, t: number) => drop({ lat: Math.round(lat * 1e6), lng: Math.round(lng * 1e6), claimedAt: start + t });
  it("skips a placeholder spot far from both neighbours", () => {
    const s = computeWrapped(input({ claimed: [at(6.52, 3.38, 0), at(20, 0, 3600 * 30), at(6.53, 3.39, 3600 * 90)] }));
    expect(s.travel.km).toBeLessThan(5);
  });
  it("doesn't count a hop faster than the road allows", () => {
    // Lagos to Ibadan (~120 km) in 20 minutes: not travelled.
    const s = computeWrapped(input({ claimed: [at(6.52, 3.38, 0), at(7.38, 3.95, 1200)] }));
    expect(s.travel.km).toBe(0);
  });
  it("keeps a real road trip", () => {
    const s = computeWrapped(input({ claimed: [at(6.52, 3.38, 0), at(7.38, 3.95, 3 * 3600)] }));
    expect(s.travel.km).toBeGreaterThan(100);
  });
});

describe("rank", () => {
  it("only shows a rank in the top half", () => {
    const finds = new Map([["a", 50], ["b", 40], ["c", 30], [ME, 1]]);
    const s = computeWrapped(input({ claimed: [drop({})], findsByRoot: finds }));
    expect(slidesFor(s)).not.toContain("rank");
    expect(summaryStats(s).some((x) => x.value.startsWith("Top"))).toBe(false);
  });
});
