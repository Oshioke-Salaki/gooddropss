import { describe, expect, it } from "vitest";
import { askFacts, oursLeft, pickTopUp, sinceTopUp, verdictFor, withNames, type Kind, type MoneyEvent, type PlayerDrop } from "./trail";

const T0 = 1_800_000_000, DAY = 86_400, now = T0 + 3 * DAY;
let n = 0;
const ev = (kind: Kind, g: number, after: number, who = "0xabc", name: string | null = null): MoneyEvent => ({
  id: `t${++n}`, tx: `t${n}`, ts: T0 + after, order: n, kind, g, who, name,
  dir: ["topup", "prize", "found", "tookback", "ubi", "received", "app_in"].includes(kind) ? "in" : "out",
});
const drop = (g: number, after: number, finder: string | null): PlayerDrop => ({
  id: String(++n), g, createdAt: T0 + after, expiry: T0 + 9 * DAY, status: finder ? "found" : "live", foundAt: finder ? T0 + after + 600 : null, finder, finderName: null, forOne: false,
});

describe("what happened to the top-up", () => {
  it("judges the last top-up, or the one picked", () => {
    const a = ev("topup", 1000, 0), b = ev("topup", 500, 100), f = ev("received", 50, 200);
    expect(pickTopUp([b, a, f])!.id).toBe(b.id);
    expect(pickTopUp([a, b, f], f.id)!.id).toBe(f.id);
    expect(pickTopUp([f])).toBeNull();
  });
  it("counts only what came after it, and drops taken back don't count as hidden", () => {
    const top = ev("topup", 1000, 0);
    const s = sinceTopUp([ev("hid", 900, -500), top, ev("hid", 800, 60), ev("tookback", 300, 90)], [], top, 500, now);
    expect(s.hidG).toBe(500);
    expect(s.hidShare).toBe(0.5);
  });
  it("spots drops found by one friend who sends the money back", () => {
    const top = ev("topup", 1000, 0);
    const s = sinceTopUp(
      [top, ev("hid", 1000, 60), ev("received", 900, 5000, "0xfriend"), ev("received", 40, 5001, "0xother")],
      [drop(500, 60, "0xfriend"), drop(500, 61, "0xfriend")], top, 900, now,
      [{ from: "0xfriend", g: 700, at: T0 + 99 }, { from: "0xfriend", g: 5, at: T0 - 99 }, { from: "0xother", g: 9, at: T0 + 99 }]);
    expect(s.foundFromTopFinderG).toBe(700);
    expect([s.finders, s.topFinderShare, s.backFromFindersG]).toEqual([1, 1, 900]);
  });
});

describe("whose G$ was spent", () => {
  it("spends the player's own G$ first when they cash out", () => {
    expect(oursLeft(1000, 55_000, [ev("cashout", 55_500, 60)])).toEqual({ shopG: 0, movedOutG: 500, heldG: 500 });
  });
  it("G$ they got later can't cover an earlier payment", () => {
    expect(oursLeft(1000, 0, [ev("shop", 1000, 60), ev("prize", 1810, 90)])).toEqual({ shopG: 1000, movedOutG: 0, heldG: 0 });
  });
  it("hides ours first", () => {
    expect(oursLeft(1000, 5000, [ev("hid", 700, 60), ev("sent", 5000, 90)])).toEqual({ shopG: 0, movedOutG: 0, heldG: 300 });
  });
  it("works out what they had before from today's balance", () => {
    const top = ev("topup", 1000, 0);
    expect(sinceTopUp([top, ev("hid", 400, 60), ev("ubi", 90, 70)], [], top, 990, now).heldBeforeG).toBe(300);
  });
});

describe("verdict", () => {
  const v = (over: Partial<Parameters<typeof verdictFor>[0]>) => verdictFor({ topUpG: 1000, hidG: 0, shopG: 0, movedOutG: 0, heldG: 1000, ageSec: 3 * DAY, found: 0, topFinderShare: 0, ...over });
  it("says what the money did", () => {
    expect(v({ hidG: 800 })).toBe("using");
    expect(v({ hidG: 400, heldG: 600 })).toBe("partly");
    expect(v({})).toBe("holding");
    expect(v({ movedOutG: 900, heldG: 100 })).toBe("moved_out");
  });
  it("tells shops apart from money sent away", () => {
    expect(v({ shopG: 1000, heldG: 0 })).toBe("shops");
    expect(v({ shopG: 200, movedOutG: 800, heldG: 0 })).toBe("moved_out");
  });
  it("points out when one person finds nearly all of it, but not after a drop or two", () => {
    expect(v({ hidG: 5000, found: 57, topFinderShare: 0.82 })).toBe("one_finder");
    expect(v({ hidG: 1000, found: 2, topFinderShare: 1 })).toBe("using");
  });
  it("never calls someone a hoarder on day one, but a cash-out counts at once", () => {
    expect(v({ ageSec: 3600 })).toBe("early");
    expect(v({ ageSec: 3600, movedOutG: 900, heldG: 100 })).toBe("moved_out");
  });
  it("a player who earned and withdrew their own money, but hid ours, is using it", () => {
    expect(v({ hidG: 900, movedOutG: 5000 })).toBe("using");
  });
});

describe("what Claude sees", () => {
  it("has no wallet, name or shop, and names go back in afterwards", () => {
    const top = ev("topup", 1000, 0, "0xteamteamteam", "Ace");
    const events = [top, ev("sent", 200, 60, "0xf00dbabef00dbabe", "tolu"), ev("shop", 50, 70, "0x5h0p5h0p", "Mama Put")];
    const s = sinceTopUp(events, [drop(100, 60, "0xf00dbabef00dbabe")], top, 700, now);
    const { facts, names } = askFacts(s, events, [drop(100, 60, "0xf00dbabef00dbabe")], 700, now, { verified: true, earlierTopUpsG: 0 });
    const json = JSON.stringify(facts);
    for (const secret of ["0x", "tolu", "Ace", "Mama"]) expect(json).not.toContain(secret);
    expect(json).toContain("Person A");
    expect(withNames("Sent 200 G$ to Person A.", names)).toBe("Sent 200 G$ to @tolu.");
  });
});
