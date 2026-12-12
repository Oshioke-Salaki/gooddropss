import { describe, it, expect } from "vitest";
import { dropReadiness, readyToGo, endsAt, leftFor, distanceLabel, type ReadinessInput } from "./dropReadiness";
import { verificationCopy, inDays } from "./verificationCopy";
import { NONE, type IdentityStatus } from "./identity";

// 12 Dec 2026, 10:00 in Lagos (UTC+1).
const NOW = Date.UTC(2026, 11, 12, 9, 0) / 1000;
const TZ = "Africa/Lagos";
const verified = (o: Partial<IdentityStatus> = {}): IdentityStatus => ({
  ...NONE, state: "verified", isProbation: false, windowDays: 180, daysLeft: 120, daysSinceAuth: 60,
  verifiedUntil: Date.UTC(2027, 3, 11) / 1000, ...o,
});
const base = (o: Partial<ReadinessInput> = {}): ReadinessInput => ({
  nowSec: NOW, expirySec: NOW + 5 * 3600, distanceM: 1200, radiusM: 100, signedIn: true,
  identity: verified(), isSelf: false, isPrivate: false, hasRiddle: false, isTask: false, timeZone: TZ, ...o,
});
const row = (rows: ReturnType<typeof dropReadiness>, key: string) => rows.find((r) => r.key === key)!;

describe("when it ends", () => {
  it("says the time plainly, today, tomorrow or the day", () => {
    expect(endsAt(NOW + 5 * 3600, NOW, TZ)).toBe("today at 3:00 pm");
    expect(endsAt(NOW + 25 * 3600, NOW, TZ)).toBe("tomorrow at 11:00 am");
    expect(endsAt(NOW + 3 * 86400, NOW, TZ)).toBe("Tue 15 Dec at 10:00 am");
  });
  it("counts down in plain units", () => {
    expect(leftFor(45 * 60)).toBe("45m");
    expect(leftFor(2 * 3600 + 13 * 60)).toBe("2h 13m");
    expect(leftFor(86400 + 3 * 3600)).toBe("1 day 3h");
    expect(leftFor(5 * 86400)).toBe("5 days");
    expect(leftFor(0)).toBe("ended");
  });
  it("hurries people in the last hour", () => {
    expect(row(dropReadiness(base({ expirySec: NOW + 1800 })), "time").state).toBe("urgent");
    expect(row(dropReadiness(base()), "time").state).toBe("ok");
  });
});

describe("how close you need to be", () => {
  it("states the radius and how far you are", () => {
    const r = row(dropReadiness(base()), "distance");
    expect(r).toMatchObject({ state: "todo", title: "Claim within 100 m", detail: "You're 1.2 km away." });
  });
  it("is done once you're in range", () => {
    expect(row(dropReadiness(base({ distanceM: 40 })), "distance")).toMatchObject({ state: "ok", title: "You're close enough" });
  });
  it("waits honestly while finding you, and explains a blocked location", () => {
    expect(row(dropReadiness(base({ distanceM: null, locating: true })), "distance").state).toBe("loading");
    const denied = row(dropReadiness(base({ distanceM: null, locationDenied: true })), "distance");
    expect(denied.action).toBeUndefined();
    expect(denied.detail).toMatch(/browser settings/);
  });
  it("asks for location when it's off", () => {
    expect(row(dropReadiness(base({ distanceM: null })), "distance")).toMatchObject({ state: "todo", action: "locate" });
  });
  it("formats distances for people", () => {
    expect(distanceLabel(0.4)).toBe("1 m");
    expect(distanceLabel(850)).toBe("850 m");
    expect(distanceLabel(1234)).toBe("1.2 km");
    expect(distanceLabel(14_400)).toBe("14 km");
  });
});

describe("who can claim, checked against you", () => {
  it("is all set for a verified hunter, with the date", () => {
    const r = row(dropReadiness(base()), "who");
    expect(r.state).toBe("ok");
    expect(r.detail).toMatch(/until 11 Apr 2027/);
  });
  it("asks to sign in, then waits, then offers a retry if the check failed", () => {
    expect(row(dropReadiness(base({ signedIn: false })), "who")).toMatchObject({ state: "todo", action: "signin" });
    expect(row(dropReadiness(base({ identity: null })), "who").state).toBe("loading");
    expect(row(dropReadiness(base({ identity: "failed" })), "who")).toMatchObject({ state: "todo", action: "retry" });
  });
  it("offers to verify, or verify again, in plain words", () => {
    expect(row(dropReadiness(base({ identity: NONE })), "who")).toMatchObject({ action: "verify", actionLabel: "Verify" });
    const lapsed = row(dropReadiness(base({ identity: verified({ state: "lapsed", isProbation: true, daysLeft: 0 }) })), "who");
    expect(lapsed).toMatchObject({ action: "verify", actionLabel: "Verify again" });
    expect(lapsed.detail).toMatch(/3 days.*6 months/);
  });
  it("warns a first-time verification is about to end, but still lets them claim", () => {
    const r = row(dropReadiness(base({ identity: verified({ isProbation: true, daysLeft: 1 }) })), "who");
    expect(r).toMatchObject({ state: "urgent", action: "verify" });
  });
  it("can't be fixed from here when GoodDollar paused the account", () => {
    expect(row(dropReadiness(base({ identity: { ...NONE, state: "blacklisted" } })), "who")).toMatchObject({ state: "blocked" });
  });
  it("tells you it's your own drop, and nothing else to do", () => {
    const rows = dropReadiness(base({ isSelf: true, hasRiddle: true }));
    expect(rows.map((r) => r.key)).toEqual(["time", "who"]);
    expect(row(rows, "who").state).toBe("blocked");
  });
});

describe("at the spot", () => {
  it("lists riddles, shop tasks, events and private drops when they apply", () => {
    const rows = dropReadiness(base({ hasRiddle: true, isTask: true, taskText: "Buy a coffee", eventTitle: "Lagos Hunt", isPrivate: true }));
    expect(rows.map((r) => r.key)).toEqual(["time", "distance", "who", "private", "riddle", "task", "event"]);
    expect(row(rows, "task").title).toBe("Shop reward: Buy a coffee");
    expect(row(rows, "event").title).toBe("Part of Lagos Hunt");
  });
  it("adds nothing for a plain drop", () => {
    expect(dropReadiness(base()).map((r) => r.key)).toEqual(["time", "distance", "who"]);
  });
});

describe("ready to go", () => {
  it("is ready when only the walk is left", () => {
    expect(readyToGo(dropReadiness(base({ hasRiddle: true })))).toBe(true);
    expect(readyToGo(dropReadiness(base({ identity: NONE })))).toBe(false);
    expect(readyToGo(dropReadiness(base({ signedIn: false })))).toBe(false);
  });
});

describe("verification copy", () => {
  it("never says re-verify, and explains the two lengths the same way", () => {
    for (const s of [NONE, verified(), verified({ isProbation: true, daysLeft: 2 }), verified({ state: "lapsed", isProbation: true }), verified({ state: "lapsed" }), { ...NONE, state: "blacklisted" as const }]) {
      const c = verificationCopy(s);
      expect(`${c.title} ${c.body} ${c.cta ?? ""}`).not.toMatch(/re-?verif/i);
    }
    expect(verificationCopy(verified({ isProbation: true, daysLeft: 2 })).body).toMatch(/3 days.*6 months/);
    expect(verificationCopy(verified()).title).toBe("Verified until 11 Apr 2027");
  });
  it("says when in plain words", () => {
    expect(inDays(0)).toBe("today");
    expect(inDays(1)).toBe("tomorrow");
    expect(inDays(4)).toBe("in 4 days");
  });
});
