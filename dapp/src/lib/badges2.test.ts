import { describe, it, expect } from "vitest";
import {
  BUILTIN_BADGES, CAP_MAX, evaluateBadges, ruleProgress, isValidRule, parseCustomDef, tierOf, categoryOf,
  bestWindow, weekendsInRow, localOffsetS, validateBadgeInput,
  type BadgeInputs, type BadgeDef, type EventFacts, type ShopFacts, type CommunityFacts,
} from "@/lib/badges";
import { badgeArt } from "@/components/profile/badgeArt";
import type { Drop } from "@/types";

const G = 10n ** 18n;
const DAY = 86_400;
// Coordinates are degrees x 1e6.
const KADUNA = { lat: 10_520_000, lng: 7_440_000 };
const LAGOS = { lat: 6_520_000, lng: 3_380_000 };
const ABUJA = { lat: 9_060_000, lng: 7_490_000 };
const ZARIA = { lat: 11_080_000, lng: 7_710_000 };
const MINNA = { lat: 9_610_000, lng: 6_550_000 };
const LOKOJA = { lat: 7_800_000, lng: 6_740_000 };
const HYDERABAD = { lat: 17_390_000, lng: 78_490_000 };

function mkDrop(over: Partial<Drop> = {}): Drop {
  return {
    id: 1n, dropper: "0xd", amount: 10n * G, claimer: "0xc",
    expiry: 0, claimedAt: 0, createdAt: 0, status: 1, ...KADUNA, hint: "",
    ...over,
  } as Drop;
}
const empty: BadgeInputs = { claimed: [], created: [], bestStreak: 0 };
const has = (s: Partial<BadgeInputs>, id: string) => evaluateBadges(BUILTIN_BADGES, { ...empty, ...s }).includes(id);
const def = (id: string) => BUILTIN_BADGES.find((b) => b.id === id)!;
// A Nigerian wall-clock time (UTC+1) on 2026-12-14 (a Monday), as unix seconds.
const ng = (h: number, m = 0, dayOffset = 0) => Date.UTC(2026, 11, 14 + dayOffset, h - 1, m) / 1000;

const ev = (over: Partial<EventFacts> = {}): EventFacts => ({ hosted: [], attended: 0, firstFinds: 0, ...over });
const hosted = (over: Partial<EventFacts["hosted"][number]> = {}) => ({ hunters: 0, drops: 0, claims: 0, firstHour: 0, cohost: false, ...over });
const shops = (over: Partial<ShopFacts> = {}): ShopFacts => ({ paidShops: 0, bestShopDays: 0, ownedPayments: 0, ownedCustomers: 0, ...over });
const community = (over: Partial<CommunityFacts> = {}): CommunityFacts => ({ referrals: 0, sponsored: 0, ...over });

describe("Badges 2: catalogue", () => {
  it("every builtin has a tier, a category, art, no emoji on new ones, and a unique id", () => {
    const ids = new Set<string>();
    for (const b of BUILTIN_BADGES) {
      expect(ids.has(b.id)).toBe(false);
      ids.add(b.id);
      expect(b.tier).toBeTruthy();
      expect(b.category).toBeTruthy();
      expect(b.tier).not.toBe("limited");
      expect(isValidRule(b.rule)).toBe(true);
      expect(badgeArt(b.id)).toBeTruthy();
    }
    expect(BUILTIN_BADGES.length).toBe(62);
  });

  it("every tier and every category has badges in it (Limited only from admin)", () => {
    const tiers = new Set(BUILTIN_BADGES.map(tierOf));
    for (const t of ["common", "rare", "epic", "legendary", "mythic"]) expect(tiers.has(t as never)).toBe(true);
    const cats = new Set(BUILTIN_BADGES.map(categoryOf));
    for (const c of ["hunting", "hiding", "streaks", "explorer", "events", "shops", "community"]) expect(cats.has(c as never)).toBe(true);
  });

  it("a fresh account with every fact source empty earns nothing", () => {
    expect(evaluateBadges(BUILTIN_BADGES, { ...empty, events: ev(), shops: shops(), community: community(), seeder: "0xseed" })).toEqual([]);
  });

  it("tierOf and categoryOf: a cap always means Limited; defaults are common and events", () => {
    const base: BadgeDef = { id: "test-badge", name: "X", emoji: "", description: "", rule: { type: "first_claim" } };
    expect(tierOf(base)).toBe("common");
    expect(categoryOf(base)).toBe("events");
    expect(tierOf({ ...base, tier: "epic", cap: 5 })).toBe("limited");
    expect(categoryOf({ ...base, category: "shops", cap: 5 })).toBe("limited");
  });
});

describe("Badges 2: hunting rules", () => {
  it("Early Bird is 4 to 7 local time, Night Owl midnight to 4", () => {
    expect(has({ claimed: [mkDrop({ claimedAt: ng(5, 30) })] }, "early-bird")).toBe(true);
    expect(has({ claimed: [mkDrop({ claimedAt: ng(7, 0) })] }, "early-bird")).toBe(false);
    expect(has({ claimed: [mkDrop({ claimedAt: ng(3, 59) })] }, "early-bird")).toBe(false);
    expect(has({ claimed: [mkDrop({ claimedAt: ng(0, 30) })] }, "night-owl")).toBe(true);
    expect(has({ claimed: [mkDrop({ claimedAt: ng(4, 0) })] }, "night-owl")).toBe(false);
    // 23:30 UTC is 00:30 in Nigeria: Night Owl by local time, not UTC.
    expect(has({ claimed: [mkDrop({ claimedAt: Date.UTC(2026, 11, 14, 23, 30) / 1000 })] }, "night-owl")).toBe(true);
  });

  it("local time uses India's +5:30 there", () => {
    expect(localOffsetS(HYDERABAD)).toBe(5.5 * 3600);
    expect(localOffsetS(KADUNA)).toBe(3600);
    // 20:00 UTC is 01:30 in Hyderabad.
    const t = Date.UTC(2026, 11, 14, 20, 0) / 1000;
    expect(has({ claimed: [mkDrop({ ...HYDERABAD, claimedAt: t })] }, "night-owl")).toBe(true);
    expect(has({ claimed: [mkDrop({ claimedAt: t })] }, "night-owl")).toBe(false); // 21:00 in Kaduna
  });

  it("private drops (0,0) never count for time-of-day badges", () => {
    expect(localOffsetS({ lat: 0, lng: 0 })).toBeNull();
    expect(has({ claimed: [mkDrop({ lat: 0, lng: 0, claimedAt: ng(5) })] }, "early-bird")).toBe(false);
  });

  it("outside the city list, the offset comes from longitude", () => {
    expect(localOffsetS({ lat: 51_500_000, lng: -120_000 })).toBe(0); // London
    expect(localOffsetS({ lat: 40_700_000, lng: -74_000_000 })).toBe(-5 * 3600); // New York
  });

  it("Hat Trick: 3 finds inside one hour, not across it", () => {
    const at = (s: number) => mkDrop({ claimedAt: 1_000_000 + s });
    expect(has({ claimed: [at(0), at(1000), at(3599)] }, "hat-trick")).toBe(true);
    expect(has({ claimed: [at(0), at(1000), at(3600)] }, "hat-trick")).toBe(false);
    expect(ruleProgress(def("hat-trick").rule, { ...empty, claimed: [at(0), at(10)] })).toEqual({ have: 2, need: 3 });
  });

  it("bestWindow ignores missing times and handles any order", () => {
    expect(bestWindow([], 60)).toBe(0);
    expect(bestWindow([0, 0, 0], 60)).toBe(0);
    expect(bestWindow([500, 100, 130, 159, 900], 60)).toBe(3);
    expect(bestWindow([100, 100, 100], 1)).toBe(3);
  });

  it("Photo Finish within 60 seconds of hiding", () => {
    expect(has({ claimed: [mkDrop({ createdAt: 1000, claimedAt: 1060 })] }, "photo-finish")).toBe(true);
    expect(has({ claimed: [mkDrop({ createdAt: 1000, claimedAt: 1061 })] }, "photo-finish")).toBe(false);
  });

  it("Chain Breaker needs the last stop of a chain", () => {
    expect(has({ claimed: [mkDrop({ hint: "[CHL]the end" })] }, "chain-breaker")).toBe(true);
    expect(has({ claimed: [mkDrop({ hint: "just a clue" })] }, "chain-breaker")).toBe(false);
  });

  it("Riddle Master counts riddles solved", () => {
    const r = (i: number) => mkDrop({ id: BigInt(i), hint: "[R]what am I" });
    expect(has({ claimed: Array.from({ length: 10 }, (_, i) => r(i)) }, "riddle-master")).toBe(true);
    expect(ruleProgress(def("riddle-master").rule, { ...empty, claimed: [r(1), r(2), mkDrop()] })).toEqual({ have: 2, need: 10 });
  });

  it("Jackpot is one 1,000 G$ find; Grandmaster is 1,000 finds", () => {
    expect(has({ claimed: [mkDrop({ amount: 1000n * G })] }, "jackpot")).toBe(true);
    expect(has({ claimed: [mkDrop({ amount: 999n * G })] }, "jackpot")).toBe(false);
    expect(ruleProgress(def("grandmaster").rule, { ...empty, claimed: [mkDrop()] })).toEqual({ have: 1, need: 1000 });
  });
});

describe("Badges 2: streaks", () => {
  // 2026-12-12 is a Saturday.
  const sat = (week: number, h = 12) => Date.UTC(2026, 11, 12 + week * 7, h - 1) / 1000;

  it("weekendsInRow counts Saturday or Sunday, consecutive weeks only", () => {
    const d = (t: number) => mkDrop({ claimedAt: t });
    expect(weekendsInRow([d(sat(0)), d(sat(1) + DAY), d(sat(2)), d(sat(3) + DAY)])).toBe(4);
    expect(weekendsInRow([d(sat(0)), d(sat(1)), d(sat(3)), d(sat(4))])).toBe(2);
    // Two finds on one weekend are one weekend.
    expect(weekendsInRow([d(sat(0)), d(sat(0) + DAY)])).toBe(1);
    // A Monday is not a weekend.
    expect(weekendsInRow([d(ng(12))])).toBe(0);
  });

  it("a Sunday 00:30 in Nigeria (Saturday 23:30 UTC) is still that weekend", () => {
    const sun = Date.UTC(2026, 11, 12, 23, 30) / 1000;
    const d = (t: number) => mkDrop({ claimedAt: t });
    expect(weekendsInRow([d(sat(0)), d(sun)])).toBe(1);
  });

  it("Weekend Warrior at 4, Unbreakable at a 100-day streak", () => {
    const d = (w: number) => mkDrop({ id: BigInt(w), claimedAt: sat(w) });
    expect(has({ claimed: [d(0), d(1), d(2), d(3)] }, "weekend-warrior")).toBe(true);
    expect(has({ claimed: [d(0), d(1), d(2)] }, "weekend-warrior")).toBe(false);
    expect(has({ claimed: [mkDrop()], bestStreak: 100 }, "unbreakable")).toBe(true);
    expect(has({ claimed: [mkDrop()], bestStreak: 99 }, "unbreakable")).toBe(false);
  });
});

describe("Badges 2: explorer", () => {
  it("cities and countries come from the city list", () => {
    const claimed = [KADUNA, LAGOS, ABUJA].map((p, i) => mkDrop({ id: BigInt(i), ...p }));
    expect(has({ claimed }, "city-hopper")).toBe(true);
    expect(has({ claimed }, "globetrotter")).toBe(false);
    expect(has({ claimed: [...claimed, mkDrop({ ...HYDERABAD })] }, "globetrotter")).toBe(true);
  });

  it("many finds in one city are one city; places off the list don't count", () => {
    const same = Array.from({ length: 9 }, (_, i) => mkDrop({ id: BigInt(i) }));
    expect(ruleProgress(def("city-hopper").rule, { ...empty, claimed: same })).toEqual({ have: 1, need: 3 });
    const far = mkDrop({ lat: 51_500_000, lng: -120_000 });
    expect(ruleProgress(def("city-hopper").rule, { ...empty, claimed: [far] })).toEqual({ have: 0, need: 3 });
  });

  it("Nomad at 6 cities", () => {
    const claimed = [KADUNA, LAGOS, ABUJA, ZARIA, MINNA, LOKOJA].map((p, i) => mkDrop({ id: BigInt(i), ...p }));
    expect(has({ claimed }, "nomad")).toBe(true);
    expect(has({ claimed: claimed.slice(0, 5) }, "nomad")).toBe(false);
  });
});

describe("Badges 2: facts from Redis", () => {
  it("missing facts give no progress and no award, never a guess", () => {
    for (const id of ["crew", "crowd-starter", "front-row", "first-spend", "open-for-business", "recruiter", "sponsor", "came-back"]) {
      expect(ruleProgress(def(id).rule, empty)).toBeNull();
      expect(has({}, id)).toBe(false);
    }
  });

  it("event host ladder: people at one event", () => {
    const e = (hunters: number) => ({ events: ev({ hosted: [hosted({ hunters, drops: hunters, claims: hunters })] }) });
    expect(has(e(10), "crowd-starter")).toBe(true);
    expect(has(e(9), "crowd-starter")).toBe(false);
    expect(has(e(50), "full-house")).toBe(true);
    expect(has(e(199), "main-stage")).toBe(false);
    expect(has(e(200), "main-stage")).toBe(true);
    // The best event counts, not the sum of them.
    expect(has({ events: ev({ hosted: [hosted({ hunters: 6 }), hosted({ hunters: 6 })] }) }, "crowd-starter")).toBe(false);
  });

  it("Season Host and Festival Maker need several big events", () => {
    const many = (n: number, hunters: number) => ({ events: ev({ hosted: Array.from({ length: n }, () => hosted({ hunters })) }) });
    expect(has(many(5, 10), "season-host")).toBe(true);
    expect(has(many(4, 10), "season-host")).toBe(false);
    expect(has(many(3, 100), "festival-maker")).toBe(true);
    expect(has(many(3, 99), "festival-maker")).toBe(false);
    expect(ruleProgress(def("season-host").rule, { ...empty, ...many(2, 12) })).toEqual({ have: 2, need: 5 });
  });

  it("Clean Sweep: every drop found, 20 or more drops", () => {
    expect(has({ events: ev({ hosted: [hosted({ drops: 20, claims: 20 })] }) }, "clean-sweep")).toBe(true);
    expect(has({ events: ev({ hosted: [hosted({ drops: 20, claims: 19 })] }) }, "clean-sweep")).toBe(false);
    expect(has({ events: ev({ hosted: [hosted({ drops: 19, claims: 19 })] }) }, "clean-sweep")).toBe(false);
  });

  it("Rush Hour, Crew, Front Row, Opening Act, Festival Circuit", () => {
    expect(has({ events: ev({ hosted: [hosted({ firstHour: 25 })] }) }, "rush-hour")).toBe(true);
    expect(has({ events: ev({ hosted: [hosted({ cohost: true, claims: 1 })] }) }, "crew")).toBe(true);
    expect(has({ events: ev({ hosted: [hosted({ cohost: true, claims: 0 })] }) }, "crew")).toBe(false);
    expect(has({ events: ev({ attended: 1 }) }, "front-row")).toBe(true);
    expect(has({ events: ev({ firstFinds: 1 }) }, "opening-act")).toBe(true);
    expect(has({ events: ev({ attended: 5 }) }, "festival-circuit")).toBe(true);
    expect(has({ events: ev({ attended: 4 }) }, "festival-circuit")).toBe(false);
  });

  it("shop badges, for payers and for owners", () => {
    expect(has({ shops: shops({ paidShops: 1 }) }, "first-spend")).toBe(true);
    expect(has({ shops: shops({ paidShops: 10 }) }, "shop-hopper")).toBe(true);
    expect(has({ shops: shops({ bestShopDays: 5 }) }, "regular")).toBe(true);
    expect(has({ shops: shops({ bestShopDays: 4 }) }, "regular")).toBe(false);
    expect(has({ shops: shops({ ownedPayments: 1 }) }, "open-for-business")).toBe(true);
    expect(has({ shops: shops({ ownedPayments: 500 }) }, "busy-counter")).toBe(true);
    expect(has({ shops: shops({ ownedCustomers: 50 }) }, "local-favourite")).toBe(true);
    expect(has({ shops: shops({ ownedCustomers: 49 }) }, "local-favourite")).toBe(false);
  });

  it("Came Back: a cashback drop from the seeding wallet, nobody else's", () => {
    const cb = mkDrop({ dropper: "0xSEED", hint: "[P:][K:shop1.7]thanks" });
    expect(has({ claimed: [cb], seeder: "0xseed" }, "came-back")).toBe(true);
    // Same tag, wrong sender: a fake.
    expect(has({ claimed: [mkDrop({ dropper: "0xother", hint: "[P:][K:shop1.7]x" })], seeder: "0xseed" }, "came-back")).toBe(false);
    // Seeder's other drops don't count.
    expect(has({ claimed: [mkDrop({ dropper: "0xseed", hint: "[P:]welcome" })], seeder: "0xseed" }, "came-back")).toBe(false);
    // No seeder configured: no progress at all.
    expect(ruleProgress(def("came-back").rule, { ...empty, claimed: [cb] })).toBeNull();
  });

  it("community: invites and sponsoring", () => {
    expect(has({ community: community({ referrals: 1 }) }, "recruiter")).toBe(true);
    expect(has({ community: community({ referrals: 24 }) }, "ambassador")).toBe(false);
    expect(has({ community: community({ referrals: 100 }) }, "kingmaker")).toBe(true);
    expect(has({ community: community({ sponsored: 1 }) }, "sponsor")).toBe(true);
    expect(has({ community: community({ sponsored: 0 }) }, "sponsor")).toBe(false);
  });
});

describe("Badges 2: rule validation", () => {
  it("accepts every new type with sane numbers, rejects bad ones", () => {
    expect(isValidRule({ type: "host_event_people", n: 10 })).toBe(true);
    expect(isValidRule({ type: "host_event_people", n: 0 })).toBe(false);
    expect(isValidRule({ type: "host_event_people", n: 1.5 })).toBe(false);
    expect(isValidRule({ type: "host_event_people", n: 1_000_000 })).toBe(false);
    expect(isValidRule({ type: "host_events_with_people", events: 3, people: 100 })).toBe(true);
    expect(isValidRule({ type: "host_events_with_people", events: 3 })).toBe(false);
    expect(isValidRule({ type: "claimed_local_hours", from: 22, to: 24 })).toBe(true);
    expect(isValidRule({ type: "claimed_local_hours", from: 5, to: 5 })).toBe(false);
    expect(isValidRule({ type: "claimed_local_hours", from: -1, to: 4 })).toBe(false);
    expect(isValidRule({ type: "finds_within", n: 3, seconds: 3600 })).toBe(true);
    expect(isValidRule({ type: "finds_within", n: 3 })).toBe(false);
    expect(isValidRule({ type: "sponsored_campaign" })).toBe(true);
    expect(isValidRule({ type: "nope" })).toBe(false);
  });
});

describe("Badges 2: stored customs", () => {
  const rule = { type: "attended_events", n: 1 };

  it("parseCustomDef reads strings and objects, and drops junk", () => {
    expect(parseCustomDef(JSON.stringify({ id: "demo-day", name: "Demo Day", rule }))?.id).toBe("demo-day");
    expect(parseCustomDef({ id: "demo-day", name: "Demo Day", rule })?.emoji).toBe("");
    expect(parseCustomDef("{not json")).toBeNull();
    expect(parseCustomDef(null)).toBeNull();
    expect(parseCustomDef({ id: "Bad Id", name: "x", rule })).toBeNull();
    expect(parseCustomDef({ id: "x", name: "x", rule: { type: "nope" } })).toBeNull();
  });

  it("a custom can't shadow a builtin or claim Limited without a cap", () => {
    expect(parseCustomDef({ id: "first-hunt", name: "Fake", rule })).toBeNull();
    const d = parseCustomDef({ id: "test-badge", name: "X", rule, tier: "limited", category: "limited" })!;
    expect(d.tier).toBeUndefined();
    expect(d.category).toBeUndefined();
    expect(tierOf(d)).toBe("common");
  });

  it("caps outside 1 to CAP_MAX are dropped", () => {
    expect(parseCustomDef({ id: "test-badge", name: "X", rule, cap: 5 })?.cap).toBe(5);
    expect(parseCustomDef({ id: "test-badge", name: "X", rule, cap: 0 })?.cap).toBeUndefined();
    expect(parseCustomDef({ id: "test-badge", name: "X", rule, cap: 2.5 })?.cap).toBeUndefined();
    expect(parseCustomDef({ id: "test-badge", name: "X", rule, cap: CAP_MAX + 1 })?.cap).toBeUndefined();
  });
});

describe("Badges 2: admin upsert checks", () => {
  const rule = { type: "attended_events", n: 1 };
  const fresh = { existing: null, holders: 0, issued: 0 };
  const input = (over: Record<string, unknown> = {}) => ({ id: "genesis-five", name: "Genesis Five", description: "The first five", rule, ...over });

  it("builds a clean def; emoji is optional", () => {
    const r = validateBadgeInput(input({ tier: "mythic", category: "events", cap: 5 }), fresh);
    expect(r).toEqual({ def: { id: "genesis-five", name: "Genesis Five", emoji: "", description: "The first five", rule, tier: "mythic", category: "events", cap: 5 } });
  });

  it("rejects bad input", () => {
    expect("error" in validateBadgeInput(input({ id: "first-hunt" }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ name: "  " }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ tier: "limited" }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ tier: "ultra" }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ category: "limited" }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ cap: -1 }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ cap: "5" }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ cap: CAP_MAX + 1 }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(input({ emoji: "123456789" }), fresh)).toBe(true);
    expect("error" in validateBadgeInput(null, fresh)).toBe(true);
  });

  it("a badge people already hold can't become Limited", () => {
    const existing = parseCustomDef(input())!;
    expect("error" in validateBadgeInput(input({ cap: 5 }), { existing, holders: 3, issued: 0 })).toBe(true);
  });

  it("once copies are out, the cap only goes up and never goes away", () => {
    const existing = parseCustomDef(input({ cap: 5 }))!;
    const was = { existing, holders: 3, issued: 3 };
    expect("def" in validateBadgeInput(input({ cap: 10 }), was)).toBe(true);
    expect("def" in validateBadgeInput(input({ cap: 5 }), was)).toBe(true);
    expect("error" in validateBadgeInput(input({ cap: 4 }), was)).toBe(true);
    expect("error" in validateBadgeInput(input({ cap: null }), was)).toBe(true);
    expect("error" in validateBadgeInput(input({ cap: 0 }), was)).toBe(true);
  });

  it("before any copies are out, the cap can change freely (not below issued)", () => {
    const existing = parseCustomDef(input({ cap: 5 }))!;
    expect("def" in validateBadgeInput(input({ cap: 2 }), { existing, holders: 0, issued: 0 })).toBe(true);
    expect("def" in validateBadgeInput(input({ cap: null }), { existing, holders: 0, issued: 0 })).toBe(true);
  });
});
