import { describe, expect, it } from "vitest";
import type { Drop } from "@/types";
import { computeWrapped, distanceLike, hasYear, yearBounds, type WrappedInput } from "@/lib/wrapped/stats";
import { checkWords, fallbackWords, polishNumbers } from "@/lib/wrapped/copy";
import { fmtDuration, fmtHour, fmtIsoDay, fmtNum, slidesFor } from "@/lib/wrapped/slides";
import { wordsFingerprint } from "@/lib/wrapped/load";

const ME = "0x1111111111111111111111111111111111111111" as const;
const A = "0x2222222222222222222222222222222222222222" as const;
const B = "0x3333333333333333333333333333333333333333" as const;
const { start } = yearBounds(2026);
const DAY = 86_400;
const wei = (g: number) => BigInt(Math.round(g * 1e6)) * 10n ** 12n;
// Lagos and Ibadan, in the micro-degrees the contract stores.
const LAGOS = { lat: 6_524_400, lng: 3_379_200 };
const IBADAN = { lat: 7_377_500, lng: 3_947_000 };

let nextId = 1n;
function drop(p: Partial<Drop>): Drop {
  return {
    id: nextId++, dropper: A, claimer: ME, amount: wei(10), expiry: 0,
    createdAt: start + 10 * DAY, claimedAt: start + 10 * DAY + 600, status: 1,
    lat: LAGOS.lat, lng: LAGOS.lng, hint: "", ...p,
  };
}

function input(p: Partial<WrappedInput>): WrappedInput {
  return {
    username: "ada", claimed: [], created: [], rootOf: (w) => w.toLowerCase(), root: ME,
    shopVisits: [], shopNames: {}, referrals: 0, badges: 0, bestStreak: 0,
    findsByRoot: new Map(), year: 2026, ...p,
  };
}

describe("computeWrapped", () => {
  it("counts only real finds from this year", () => {
    const s = computeWrapped(input({
      claimed: [
        drop({ amount: wei(250) }),
        drop({ dropper: B, claimedAt: start + 20 * DAY }),
        drop({ hint: "[P:][W]Welcome" }),                 // welcome chest
        drop({ claimedAt: start - DAY }),                  // last year
        drop({ status: 2 }),                               // taken back, not found
      ],
    }));
    expect(s.found.count).toBe(2);
    expect(s.found.g).toBeCloseTo(260);
    expect(s.found.legendary).toBe(1);
    expect(s.found.hunters).toBe(2);
    expect(s.found.first?.at).toBe(start + 10 * DAY + 600);
    expect(s.found.biggest?.g).toBeCloseTo(250);
  });

  it("measures travel between finds in order", () => {
    const s = computeWrapped(input({
      claimed: [
        drop({ claimedAt: start + 1 * DAY }),
        drop({ claimedAt: start + 2 * DAY, ...IBADAN }),
        drop({ claimedAt: start + 3 * DAY, lat: 0, lng: 0 }), // no place: skipped
      ],
    }));
    expect(s.travel.km).toBeGreaterThan(100);
    expect(s.travel.km).toBeLessThan(130);
    expect(s.travel.longestHopKm).toBeCloseTo(s.travel.km, 0);
    expect(s.travel.spots).toBe(2);
    expect(s.persona).toBe("roamer"); // 3 finds, one 100+ km trip
  });

  it("ranks against everyone's finds and picks a persona", () => {
    const mine = Array.from({ length: 6 }, (_, i) => drop({ claimedAt: start + i * DAY + 23 * 3600 }));
    const s = computeWrapped(input({
      claimed: mine,
      findsByRoot: new Map([[ME, 6], [A, 10], [B, 1], ["0x4", 2]]),
    }));
    expect(s.rank).toEqual({ position: 2, of: 4, topPercent: 50 });
    expect(s.rhythm.nightFinds).toBe(6);
    expect(s.persona).toBe("owl");
  });

  it("knows when there is no year to show", () => {
    const s = computeWrapped(input({}));
    expect(hasYear(s)).toBe(false);
    expect(slidesFor(s)).toEqual(["intro", "persona", "goals", "share"]);
  });
});

describe("slides and formatting", () => {
  it("skips slides with nothing to say", () => {
    const s = computeWrapped(input({ created: [drop({ dropper: ME, claimer: A })] }));
    const ids = slidesFor(s);
    expect(ids).toContain("hid");
    expect(ids).not.toContain("found");
    expect(ids).not.toContain("travel");
    expect(ids.at(-1)).toBe("share");
  });

  it("formats numbers, times and days", () => {
    expect(fmtNum(1234.5)).toBe("1,235");
    expect(fmtNum(12.25)).toBe("12.3");
    expect(fmtDuration(42)).toBe("42 seconds");
    expect(fmtDuration(200)).toBe("3 minutes");
    expect(fmtDuration(7300)).toBe("2 hours");
    expect(fmtHour(0)).toBe("12 am");
    expect(fmtHour(13)).toBe("1 pm");
    expect(fmtIsoDay("2026-03-14")).toBe("14 March");
  });

  it("makes distance relatable", () => {
    expect(distanceLike(0.05)).toBeNull();
    expect(distanceLike(1.05)).toEqual({ n: 10, unit: "football pitches" });
    expect(distanceLike(84.39)?.unit).toBe("marathons");
    expect(distanceLike(1520)).toEqual({ n: 2, unit: "Lagos to Abuja road trips" });
  });
});

describe("words", () => {
  const s = computeWrapped(input({
    claimed: Array.from({ length: 12 }, (_, i) => drop({ claimedAt: start + i * DAY, amount: wei(100) })),
  }));
  const good = {
    persona: "The Steady Collector",
    personaLine: "You found 12 drops and never slowed down.",
    quips: { found: "1,200 G$ in your pocket.", travel: "", rhythm: "", hid: "", shops: "", squad: "" },
    goals: ["Hide your first drop", "Visit a GoodSpot", "Bring a friend"],
    shareLine: "My GoodDrops 2026: 12 drops found.",
  };

  it("accepts a good answer", () => {
    expect(checkWords(good, s)).not.toBeNull();
  });

  it("rejects crypto words, made-up numbers and the wrong shape", () => {
    expect(checkWords({ ...good, personaLine: "A true crypto native." }, s)).toBeNull();
    expect(checkWords({ ...good, personaLine: "You found 9,999 drops." }, s)).toBeNull();
    expect(checkWords({ ...good, goals: ["Only one"] }, s)).toBeNull();
    expect(checkWords({ ...good, persona: "Steady Collector" }, s)).toBeNull();
    expect(checkWords("not json", s)).toBeNull();
  });

  it("writes numbers with commas and dates in words", () => {
    const out = checkWords({ ...good, quips: { ...good.quips, found: "1200 G$ in your pocket." } }, s);
    expect(out?.quips.found).toBe("1,200 G$ in your pocket.");
    expect(polishNumbers("On 2026-08-19 you found 71940 G$ in 2026.")).toBe("On 19 August you found 71,940 G$ in 2026.");
    expect(polishNumbers("At least 1234.5 km, 214.6 km, 12 drops, 4,500 G$.")).toBe("At least 1,234.5 km, 214.6 km, 12 drops, 4,500 G$.");
  });

  it("passes its own hand-written words", () => {
    expect(checkWords(fallbackWords(s), s)).not.toBeNull();
    const quiet = computeWrapped(input({}));
    expect(checkWords(fallbackWords(quiet), quiet)).not.toBeNull();
  });

  it("only rewrites words when the year really changes", () => {
    const more = computeWrapped(input({
      claimed: Array.from({ length: 13 }, (_, i) => drop({ claimedAt: start + i * DAY, amount: wei(100) })),
    }));
    expect(wordsFingerprint(more)).toBe(wordsFingerprint(s));
  });
});
