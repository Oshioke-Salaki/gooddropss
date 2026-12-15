import { describe, it, expect } from "vitest";
import { eventBadgeFacts } from "@/lib/badgeEvents";
import type { GdEvent } from "@/lib/events";
import type { Drop } from "@/types";

const HOST = "0xhost", COHOST = "0xco", HOST_ALT = "0xhost2";
const NOW = 2_000_000;
const START = 1_000_000;

function mkEvent(over: Partial<GdEvent> = {}): GdEvent {
  return {
    id: "e1", title: "Meetup", description: "", category: "meetup", venueName: "Hall", lat: 0, lng: 0,
    startsAt: START, endsAt: START + 7200, budgetG: 100, link: "", cohosts: [],
    organizer: HOST, status: "approved", createdAt: 0, updatedAt: 0,
    ...over,
  } as GdEvent;
}
let nextId = 1n;
function find(claimer: string, claimedAt = START + 60, over: Partial<Drop> = {}): Drop {
  return { id: nextId++, dropper: HOST, amount: 1n, claimer, expiry: 0, claimedAt, createdAt: START, status: 1, lat: 0, lng: 0, hint: "[E:e1]x", ...over } as Drop;
}
const open = (over: Partial<Drop> = {}) => find("0x0000000000000000000000000000000000000000", 0, { status: 0, ...over });

/** Wallets "0xa1", "0xa2" belong to the same person "0xa". */
const rootOf = (w: string) => {
  const l = w.toLowerCase();
  if (l === "0xa1" || l === "0xa2") return "0xa";
  if (l === HOST_ALT) return HOST;
  return l;
};
const facts = (root: string, events: GdEvent[], drops: Drop[], now = NOW) =>
  eventBadgeFacts({ root, events, dropsByEvent: new Map([["e1", drops]]), rootOf, now });

describe("eventBadgeFacts: hosts", () => {
  it("counts each person once across their wallets", () => {
    const f = facts(HOST, [mkEvent()], [find("0xa1"), find("0xa2"), find("0xb")]);
    expect(f.hosted).toEqual([{ hunters: 2, drops: 3, claims: 3, firstHour: 3, cohost: false }]);
  });

  it("the host's own finds (any of their wallets) don't count as people", () => {
    const f = facts(HOST, [mkEvent()], [find(HOST), find(HOST_ALT), find("0xb")]);
    expect(f.hosted[0].hunters).toBe(1);
    expect(f.hosted[0].firstHour).toBe(1);
  });

  it("a co-host's finds don't count either, and the co-host sees it as co-hosted", () => {
    const e = mkEvent({ cohosts: [COHOST] });
    const drops = [find("0xb"), find(COHOST), find("0xc", START + 30, { dropper: COHOST })];
    expect(facts(HOST, [e], drops).hosted[0]).toMatchObject({ hunters: 2, cohost: false });
    expect(facts(COHOST, [e], drops).hosted[0]).toMatchObject({ hunters: 2, cohost: true });
  });

  it("only the hosts' drops count, so nobody can tag drops onto someone else's event", () => {
    const f = facts(HOST, [mkEvent()], [find("0xb"), find("0xc", START + 60, { dropper: "0xstranger" })]);
    expect(f.hosted[0]).toMatchObject({ hunters: 1, drops: 1 });
  });

  it("first hour is [start, start + 1h)", () => {
    const f = facts(HOST, [mkEvent()], [find("0xb", START - 1), find("0xc", START), find("0xd", START + 3599), find("0xe", START + 3600)]);
    expect(f.hosted[0].firstHour).toBe(2);
  });

  it("clean sweep data: drops vs claims, unclaimed drops included", () => {
    const f = facts(HOST, [mkEvent()], [find("0xb"), open(), open()]);
    expect(f.hosted[0]).toMatchObject({ drops: 3, claims: 1 });
  });

  it("only approved events that have started count", () => {
    for (const e of [mkEvent({ status: "pending" as GdEvent["status"] }), mkEvent({ status: "rejected" as GdEvent["status"] }), mkEvent({ startsAt: NOW + 1 })]) {
      expect(facts(HOST, [e], [find("0xb")]).hosted).toEqual([]);
    }
  });

  it("the same event listed twice is counted once", () => {
    expect(facts(HOST, [mkEvent(), mkEvent()], [find("0xb")]).hosted).toHaveLength(1);
  });
});

describe("eventBadgeFacts: hunters", () => {
  it("attending: found a host drop at the event, with any wallet", () => {
    const f = facts("0xa", [mkEvent()], [find("0xa2"), find("0xb")]);
    expect(f.attended).toBe(1);
    expect(f.hosted).toEqual([]);
  });

  it("a host never 'attends' their own event", () => {
    const f = facts(HOST, [mkEvent()], [find(HOST)]);
    expect(f.attended).toBe(0);
  });

  it("first find goes to the earliest find; ties go to the lower drop id", () => {
    const early = find("0xb", START + 10);
    const mine = find("0xa1", START + 20);
    expect(facts("0xa", [mkEvent()], [mine, early]).firstFinds).toBe(0);
    expect(facts("0xb", [mkEvent()], [mine, early]).firstFinds).toBe(1);
    const t1 = find("0xc", START + 5, { id: 900n });
    const t2 = find("0xd", START + 5, { id: 901n });
    expect(facts("0xc", [mkEvent()], [t2, t1]).firstFinds).toBe(1);
    expect(facts("0xd", [mkEvent()], [t2, t1]).firstFinds).toBe(0);
  });

  it("a stranger's drop at the event doesn't make you an attendee", () => {
    const f = facts("0xb", [mkEvent()], [find("0xb", START + 5, { dropper: "0xstranger" })]);
    expect(f.attended).toBe(0);
  });
});
