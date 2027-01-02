import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drop } from "@/types";
import { emptySteps, partnersReport, partnerUpdate, sumPartnerSteps, type PartnerSeen } from "./partnerStats";

const NOW = 1_798_900_000, DAY = 86_400;
const w = (c: string) => `0x${c.repeat(40)}`;
const A = w("a"), B = w("b"), C = w("c"), X = w("d"), ZERO = w("0");
let id = 0n;
const hid = (who: string, ago: number, g = 50n): Drop => ({ id: ++id, dropper: who, claimer: ZERO, amount: g * 10n ** 18n, createdAt: NOW - ago, claimedAt: 0, expiry: NOW + DAY, status: 0, lat: 0, lng: 0, hint: "" } as Drop);
const got = (who: string, ago: number, g = 50n): Drop => ({ ...hid(X, 60 * DAY, g), status: 1, claimer: who, claimedAt: NOW - ago } as Drop);
const seen = (address: string, ago = 0, o: Partial<PartnerSeen> = {}): PartnerSeen => ({ partner: "goodbuild", via: "door", address, first: NOW - ago, last: NOW - ago, ...o });
const run = (o: Partial<Parameters<typeof partnersReport>[0]>) =>
  partnersReport({ ids: ["goodbuild", "goodcash"], seen: [], steps: {}, drops: [], roots: new Map(), friends: new Map(), verified: new Set(), now: NOW, ...o });
const gb = (o: Parameters<typeof run>[0]) => run(o).partners[0];

describe("partnersReport", () => {
  it("calls someone new when their first drop ever was with the partner's wallet, even before we counted", () => {
    const r = gb({ seen: [seen(A)], drops: [got(A, 20 * DAY), hid(A, 2 * DAY, 10n)] });
    expect(r).toMatchObject({ people: 1, brought: 1, here: 0, brought7d: 0, active7d: 1, played: 1, cameBack: 1, found: 1, foundG: 50, hidden: 1, hiddenG: 10 });
  });

  it("calls someone already here when they played first with another wallet of theirs", () => {
    const r = gb({ seen: [seen(A)], roots: new Map([[A, B], [B, B]]), drops: [got(B, 9 * DAY), got(A, DAY)] });
    expect(r).toMatchObject({ brought: 0, here: 1, found: 1 });
    expect(r.list[0].origin).toBe("here");
  });

  it("counts people who signed in but never played", () => {
    expect(gb({ seen: [seen(A)], drops: [got(B, DAY)] })).toMatchObject({ people: 1, idle: 1, brought: 0, played: 0 });
  });

  it("counts a link visitor only from that visit on", () => {
    const link = { via: "link" as const };
    const r = gb({ seen: [seen(A, 3 * DAY, link), seen(B, 3 * DAY, link)], drops: [got(A, DAY), got(B, 10 * DAY), got(B, DAY)] });
    expect(r).toMatchObject({ people: 2, brought: 1, here: 1, found: 2 });
  });

  it("counts one person with two wallets once, and once across partners", () => {
    const r = run({ seen: [seen(A, 5 * DAY), seen(B, DAY), seen(C, 0, { partner: "goodcash" })], roots: new Map([[B, A], [C, A]]), drops: [got(A, 2 * DAY)] });
    expect(r.partners.map((p) => p.people)).toEqual([1, 1]);
    expect(r).toMatchObject({ people: 1, brought: 1, brought7d: 1, since: NOW - 5 * DAY });
    expect(r.partners[1]).toMatchObject({ here: 1, brought: 0 });
  });

  it("compares with everyone who was new this week", () => {
    const r = run({ seen: [seen(A)], drops: [got(A, DAY), got(B, DAY), got(C, 30 * DAY)] });
    expect(r).toMatchObject({ brought7d: 1, allNew7d: 2 });
  });

  it("puts new people on the day of their first drop, and each person once a day", () => {
    const d = gb({ seen: [seen(A)], drops: [got(A, DAY), got(A, DAY), got(A, 0)] }).days;
    expect(d).toHaveLength(14);
    expect(d.slice(-2).map((x) => [x.playing, x.brought])).toEqual([[1, 1], [1, 0]]);
  });

  it("adds friends and face checks by person, and says when the check couldn't be read", () => {
    const base = { seen: [seen(A), seen(B)], friends: new Map([[A, 3]]) };
    expect(gb({ ...base, verified: new Set([A]) })).toMatchObject({ friends: 3, verified: 1 });
    expect(gb({ ...base, verified: null }).verified).toBeNull();
  });

  it("flags a broken sign-in only when tries fail and nobody gets in", () => {
    const s = (o: object) => ({ goodbuild: { ...emptySteps(), ...o } });
    expect(gb({ steps: s({ failed: 3 }) }).broken).toBe(true);
    expect(gb({ steps: s({ failed: 2 }) }).broken).toBe(false);
    expect(gb({ steps: s({ failed: 9, signed_in: 1 }) }).broken).toBe(false);
    expect(gb({ steps: s({ cancelled: 9 }) }).broken).toBe(false);
  });

  it("is empty, not broken, with nobody recorded", () => {
    expect(run({ drops: [got(A, DAY)] })).toMatchObject({ since: null, people: 0, brought: 0, allNew7d: 1 });
  });
});

it("adds daily counters per partner", () => {
  const s = sumPartnerSteps(["goodbuild", "goodcash"], [{ "goodbuild:tapped": "2", "goodcash:tapped": 5, junk: 1 }, null, { "goodbuild:tapped": 1 }]);
  expect([s.goodbuild.tapped, s.goodcash.tapped, s.goodcash.failed]).toEqual([3, 5, 0]);
});

it("writes an update for the partner without names or wallets", () => {
  const t = partnerUpdate("GoodBuildIt", gb({ seen: [seen(A)], drops: [got(A, DAY)] }), NOW);
  expect(t).toContain("1 person has come to GoodDrops from GoodBuildIt.");
  expect(t).not.toContain("0x");
});

describe("in the browser", () => {
  const store = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  let local: ReturnType<typeof store>, fetched: unknown[];
  const load = async () => { vi.resetModules(); return { ...(await import("./partnerClient")), ...(await import("./partner")) }; };
  beforeEach(() => {
    local = store(); fetched = [];
    vi.stubGlobal("window", {}); vi.stubGlobal("localStorage", local); vi.stubGlobal("sessionStorage", store());
    vi.stubGlobal("fetch", vi.fn(async (_u: string, o: { body: string }) => { fetched.push(JSON.parse(o.body)); return new Response(); }));
    vi.stubEnv("NODE_ENV", "production");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("counts a partner link once a visit and opens their sign-in for someone new", async () => {
    const m = await load();
    m.notePartnerLink("?via=goodbuild"); m.notePartnerLink("?via=goodbuild");
    expect(fetched).toEqual([{ partner: "goodbuild", step: "visit" }]);
    expect(m.lastPartner()?.id).toBe("goodbuild");
    expect(m.partnerLinkVisit()).toBe("goodbuild");
  });

  it("never changes how someone who has signed in before signs in, and ignores unknown partners", async () => {
    local.setItem("gd:lastLogin", "gooddrops");
    const m = await load();
    m.notePartnerLink("?via=goodbuild");
    expect(m.lastPartner()).toBeUndefined();
    fetched.length = 0;
    m.notePartnerLink("?via=evil"); m.notePartnerLink("");
    expect(fetched).toEqual([]);
  });

  it("reports a wallet once a day, and nothing from local development", async () => {
    const m = await load();
    m.reportPartnerWallet("goodbuild", "door", A); m.reportPartnerWallet("goodbuild", "door", A);
    expect(fetched).toHaveLength(1);
    vi.stubGlobal("sessionStorage", store()); // a new visit, same day
    m.reportPartnerWallet("goodbuild", "door", A);
    expect(fetched).toHaveLength(1);
    vi.stubEnv("NODE_ENV", "development");
    m.reportPartnerWallet("goodcash", "door", A);
    expect(fetched).toHaveLength(1);
  });
});
