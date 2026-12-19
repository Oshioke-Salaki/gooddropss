import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanDollars, nairaForDollars, dollarsForNaira, dollarProblem, groupDollars,
  amountProblem, cleanNaira, formatUsd, keyMode, parseTopUpQuote, partnerRefFor, perNaira, toTopUpView,
  topUpFromEvent, topUpKey, topUpStage, validNaira,
} from "@/lib/topup";
import { versionAtLeast } from "@/lib/goodcashWidget";
import { newer } from "@/hooks/useTopUp";

const W = "0x1111111111111111111111111111111111111111";
const ID = "tu_0123456789abcdef01234567";
const QUOTE = {
  object: "topup_quote", mode: "live", amountNaira: 5000, asset: "g",
  youGet: { amount: 28915, minimum: 28166 },
  fees: [{ label: "Payment partner fee", usd: 0.02 }, { label: "Network and exchange fee", usd: 0.0543 }],
  minimumNaira: 1000, validForSeconds: 30,
};
const view = (status: string, extra: Record<string, unknown> = {}) =>
  toTopUpView({ id: ID, status, amountNaira: 5000, asset: "g", wallet: W, createdAt: "2026-12-19T10:00:00Z", ...extra })!;

describe("amounts", () => {
  it("keeps whole naira inside GoodCash's limits", () => {
    expect(validNaira(1000)).toBe(true);
    expect(validNaira(999)).toBe(false);
    expect(validNaira(2_000_001)).toBe(false);
    expect(validNaira(1500.5)).toBe(false);
    expect(cleanNaira("₦05,000")).toBe("5000");
    expect(cleanNaira("99999999")).toBe("2000000");
    expect(cleanNaira("abc")).toBe("");
  });
  it("explains a too-small or too-large amount, and says nothing before one is typed", () => {
    expect(amountProblem(0)).toBeNull();
    expect(amountProblem(500)).toMatch(/smallest amount is ₦1,000/);
    expect(amountProblem(3_000_000)).toMatch(/most at once/);
    expect(amountProblem(5000)).toBeNull();
  });
});

describe("typing the amount in dollars", () => {
  it("cleans dollar input to digits and two decimals", () => {
    expect(cleanDollars("1,250.509")).toBe("1250.50");
    expect(cleanDollars("$50")).toBe("50");
    expect(cleanDollars(".5")).toBe("0.5");
    expect(cleanDollars("007")).toBe("7");
    expect(cleanDollars("1.2.3")).toBe("1.23");
    expect(cleanDollars("")).toBe("");
  });
  it("turns dollars into whole naira at GoodCash's rate, and back", () => {
    expect(nairaForDollars(50, 1486.14)).toBe(74307);
    expect(nairaForDollars(0, 1486.14)).toBe(0);
    expect(nairaForDollars(50, null)).toBe(0);
    expect(dollarsForNaira(74307, 1486.14)).toBe("50");
    expect(dollarsForNaira(100000, 1486.14)).toBe("67.29");
    expect(dollarsForNaira(5000, null)).toBe("");
  });
  it("states the limits in dollars, with the naira beside them", () => {
    expect(dollarProblem(500, 1486.14)).toBe("The smallest amount is about $0.68 (₦1,000).");
    expect(dollarProblem(3_000_000, 1486.14)).toBe("The most at once is about $1,345.76 (₦2,000,000).");
    expect(dollarProblem(74307, 1486.14)).toBeNull();
  });
  it("groups thousands and keeps typed decimals", () => {
    expect(groupDollars("1250.5")).toBe("1,250.5");
    expect(groupDollars("1250.")).toBe("1,250.");
    expect(groupDollars("12")).toBe("12");
  });
});

describe("quotes", () => {
  it("reads GoodCash's quote as given, every fee line kept", () => {
    const q = parseTopUpQuote(QUOTE)!;
    expect(q.youGet).toEqual({ amount: 28915, minimum: 28166 });
    expect(q.fees.map((f) => f.label)).toEqual(["Payment partner fee", "Network and exchange fee"]);
    expect(perNaira(q)).toBeCloseTo(5.783, 3);
  });
  it("refuses a quote with nothing to show, and never shows a minimum above the estimate", () => {
    expect(parseTopUpQuote(null)).toBeNull();
    expect(parseTopUpQuote({ ...QUOTE, youGet: { amount: 0 } })).toBeNull();
    expect(parseTopUpQuote({ ...QUOTE, youGet: { amount: 100, minimum: 120 } })!.youGet.minimum).toBe(100);
    expect(parseTopUpQuote({ ...QUOTE, fees: [{ label: "x", usd: "1" }] })!.fees).toEqual([]);
  });
  it("prints small dollar lines plainly", () => {
    expect(formatUsd(0.0543)).toBe("$0.05");
    expect(formatUsd(0.004)).toBe("under $0.01");
  });
});

describe("statuses", () => {
  it("accepts only real GoodCash top-ups", () => {
    expect(view("paid_in").status).toBe("paid_in");
    expect(toTopUpView({ id: "tu_bad", status: "delivered" })).toBeNull();
    expect(toTopUpView({ id: ID, status: "paid" })).toBeNull();
    expect(view("delivered", { txHash: "nope" }).txHash).toBeNull();
  });
  it("maps statuses to the three steps", () => {
    expect(topUpStage("awaiting_payment")).toBe(0);
    expect(topUpStage("paid_in")).toBe(1);
    expect(topUpStage("delivered")).toBe(2);
  });
  it("never moves the screen backwards on a late event", () => {
    expect(newer(view("paid_in"), view("awaiting_payment")).status).toBe("paid_in");
    expect(newer(view("delivered"), view("paid_in")).status).toBe("delivered");
    expect(newer(view("awaiting_payment"), view("failed")).status).toBe("failed");
    expect(newer(null, view("paid_in")).status).toBe("paid_in");
  });
  it("reads the top-up out of a panel event", () => {
    expect(topUpFromEvent({ type: "topup.created", topUp: { id: ID, status: "awaiting_payment", amountNaira: 5000 } })?.id).toBe(ID);
    expect(topUpFromEvent({ type: "closed" })).toBeNull();
  });
  it("tags every order with the wallet", () => {
    expect(partnerRefFor("0xABC")).toBe("gd:0xabc");
  });
});

describe("the publishable key and GoodCash's panel", () => {
  it("only accepts a publishable key, never a secret one", () => {
    expect(topUpKey("gc_pk_live_ABC123")).toBe("gc_pk_live_ABC123");
    expect(topUpKey(" gc_pk_test_x ")).toBe("gc_pk_test_x");
    expect(topUpKey("gc_sk_live_ABC")).toBeNull();
    expect(topUpKey(undefined)).toBeNull();
    expect(keyMode("gc_pk_live_a")).toBe("live");
    expect(keyMode("gc_pk_test_a")).toBe("test");
  });
  it("needs the panel version that delivers to a wallet with nothing to sign", () => {
    expect(versionAtLeast("0.4.0", "0.4.0")).toBe(true);
    expect(versionAtLeast("0.10.0", "0.4.0")).toBe(true);
    expect(versionAtLeast("0.3.9", "0.4.0")).toBe(false);
    expect(versionAtLeast(undefined, "0.4.0")).toBe(false);
    expect(versionAtLeast("beta", "0.4.0")).toBe(false);
  });
});

describe("server: records only what GoodCash says is this wallet's", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GOODCASH_SECRET_KEY", "gc_sk_test_x");
    vi.stubEnv("NEXT_PUBLIC_GOODCASH_PK", "gc_pk_test_x");
    (globalThis as { __gcMemStore?: unknown }).__gcMemStore = undefined;
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  const gcTopUp = (extra: Record<string, unknown> = {}) => ({
    id: ID, object: "topup", mode: "test", status: "awaiting_payment", amountNaira: 5000, asset: "g", wallet: W,
    partnerRef: partnerRefFor(W), createdAt: "2026-12-19T10:00:00Z", ...extra,
  });

  it("is on only when the publishable and secret keys are the same mode", async () => {
    vi.stubEnv("GOODCASH_SHOW_TEST", "1");
    let m = await import("@/lib/topupServer");
    expect(m.topUpEnabled()).toBe(true);
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_GOODCASH_PK", "gc_pk_live_x");
    m = await import("@/lib/topupServer");
    expect(m.topUpEnabled()).toBe(false);
  });

  it("keeps a top-up a browser points to only when GoodCash says it is that wallet's", async () => {
    const m = await import("@/lib/topupServer");
    const { store } = await import("@/lib/goodcashServer");
    const s = store()!;
    fetchMock.mockImplementationOnce(() => reply(gcTopUp({ wallet: "0x2222222222222222222222222222222222222222", partnerRef: null })));
    expect(await m.trackTopUp(s, ID, W)).toBeNull();
    fetchMock.mockImplementationOnce(() => reply(gcTopUp()));
    expect((await m.trackTopUp(s, ID, W))?.status).toBe("awaiting_payment");
    // Already known: no second call to GoodCash, and another wallet can't claim it.
    expect(await m.trackTopUp(s, ID, "0x3333333333333333333333333333333333333333")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe(`https://api.goodcash.xyz/v1/topups/${ID}`);
  });

  it("follows webhooks for our orders only, and counts a delivered one once", async () => {
    const m = await import("@/lib/topupServer");
    const { store } = await import("@/lib/goodcashServer");
    const s = store()!;
    expect(await m.syncTopUp(s, gcTopUp({ partnerRef: "someone-else" }))).toBeNull();
    await m.syncTopUp(s, gcTopUp({ status: "paid_in" }));
    await m.syncTopUp(s, gcTopUp({ status: "delivered" }));
    await m.syncTopUp(s, gcTopUp({ status: "delivered" }));
    const t = await m.topUpTotals(s);
    expect({ count: t.count, naira: t.naira, people: t.people }).toEqual({ count: 1, naira: 5000, people: 1 });
    expect(t.recent.map((r) => r.id)).toEqual([ID]);
    const list = await m.listTopUps(s, W);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe("delivered");
    expect(fetchMock).not.toHaveBeenCalled(); // finished ones are never re-read
  });

  it("re-reads an unfinished top-up from GoodCash when a webhook is late", async () => {
    const m = await import("@/lib/topupServer");
    const { store } = await import("@/lib/goodcashServer");
    const s = store()!;
    await m.syncTopUp(s, gcTopUp());
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 60_000);
    fetchMock.mockImplementationOnce(() => reply(gcTopUp({ status: "paid_in" })));
    const list = await m.listTopUps(s, W);
    vi.useRealTimers();
    expect(list[0].status).toBe("paid_in");
  });

  it("gets a quote with the secret key and refuses amounts outside the limits without asking", async () => {
    const m = await import("@/lib/topupServer");
    expect((await m.quoteTopUp(500, "g")).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockImplementationOnce(() => reply({ ...QUOTE, mode: "test" }));
    const r = await m.quoteTopUp(5000, "g");
    expect(r.ok && r.data.youGet.amount).toBe(28915);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.goodcash.xyz/v1/topup/quote?amountNaira=5000&asset=g");
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer gc_sk_test_x" });
    // Cached briefly: typing the same amount again doesn't ask again.
    await m.quoteTopUp(5000, "g");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes GoodCash's own words through when top-ups are off", async () => {
    const m = await import("@/lib/topupServer");
    fetchMock.mockImplementationOnce(() => reply({ error: { code: "topups_not_enabled", message: "Top-ups aren't switched on." } }, 403));
    const r = await m.quoteTopUp(7000, "g");
    expect(!r.ok && r.error.code).toBe("topups_not_enabled");
  });
});
