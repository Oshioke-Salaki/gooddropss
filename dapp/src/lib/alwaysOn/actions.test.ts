import { describe, it, expect } from "vitest";
import { FakeRedis } from "@/lib/testing/fakeRedis";
import { adminAct, sponsorAct, actionDigest, OPEN_MAX, newShareToken, SHARE_RE } from "@/lib/alwaysOn/actions";
import { verifyAonSignature, SIG_WINDOW_MS } from "@/lib/alwaysOn/auth";
import { DEFAULTS, aonMessage, settingsDigest, validateSettings } from "@/lib/alwaysOn/config";
import { aonKeys, getCampaign, type Kv } from "@/lib/alwaysOn/store";

const A = "0xA11CE00000000000000000000000000000000003";
const B = "0xb0b0000000000000000000000000000000000004";
const SETTINGS = { ...DEFAULTS, name: "Kaduna Fresh", description: "Juice for hunters", areas: [{ kind: "city", cityId: "kaduna" }] };
const kvOf = () => new FakeRedis() as unknown as Kv;

async function created(kv: Kv) {
  const r = await sponsorAct(kv, A, { action: "create", settings: SETTINGS }, 100, { newId: "aontest1" });
  if (!r.ok) throw new Error(r.error);
  return r.campaign;
}

describe("always-on campaign actions", () => {
  it("a new campaign waits for review, owned by the signer in lowercase", async () => {
    const kv = kvOf();
    const c = await created(kv);
    expect(c).toMatchObject({ id: "aontest1", sponsor: A.toLowerCase(), status: "pending" });
    expect(await kv.smembers(aonKeys.index())).toEqual(["aontest1"]);
    expect(await kv.smembers(aonKeys.byOwner(A))).toEqual(["aontest1"]);
  });

  it("rejects bad settings with words a sponsor can act on", async () => {
    const r = await sponsorAct(kvOf(), A, { action: "create", settings: { ...SETTINGS, areas: [] } }, 1);
    expect(r).toEqual({ ok: false, status: 400, error: "Pick at least one area." });
  });

  it("caps open campaigns per sponsor", async () => {
    const kv = kvOf();
    for (let i = 0; i < OPEN_MAX; i++) expect((await sponsorAct(kv, A, { action: "create", settings: SETTINGS }, i, { newId: `aonx${i}aaaa` })).ok).toBe(true);
    const r = await sponsorAct(kv, A, { action: "create", settings: SETTINGS }, 9, { newId: "aonxtra1" });
    expect(r.ok).toBe(false);
  });

  it("only the owner can change a campaign", async () => {
    const kv = kvOf();
    await created(kv);
    expect(await sponsorAct(kv, B, { action: "withdraw", id: "aontest1" }, 2)).toMatchObject({ ok: false, status: 404 });
    expect((await getCampaign(kv, "aontest1"))!.status).toBe("pending");
  });

  it("approve, pause, resume; a sponsor can't resume an admin pause", async () => {
    const kv = kvOf();
    await created(kv);
    expect((await adminAct(kv, { action: "approve", id: "aontest1" }, 2)).ok).toBe(true);
    expect(await sponsorAct(kv, A, { action: "pause", id: "aontest1" }, 3)).toMatchObject({ ok: true, campaign: { status: "paused", pausedBy: "sponsor" } });
    expect(await sponsorAct(kv, A, { action: "resume", id: "aontest1" }, 4)).toMatchObject({ ok: true, campaign: { status: "active" } });
    await adminAct(kv, { action: "pause", id: "aontest1", note: "Checking a report" }, 5);
    expect(await sponsorAct(kv, A, { action: "resume", id: "aontest1" }, 6)).toMatchObject({ ok: false, status: 403 });
    expect((await adminAct(kv, { action: "resume", id: "aontest1" }, 7)).ok).toBe(true);
  });

  it("changing what hunters see goes back to review; pace and budget apply straight away", async () => {
    const kv = kvOf();
    await created(kv);
    await adminAct(kv, { action: "approve", id: "aontest1" }, 2);
    const budget = await sponsorAct(kv, A, { action: "update", id: "aontest1", settings: { ...SETTINGS, totalBudgetG: 60_000, dailyCapG: 3000 } }, 3);
    expect(budget).toMatchObject({ ok: true, review: false, campaign: { status: "active", totalBudgetG: 60_000 } });
    const renamed = await sponsorAct(kv, A, { action: "update", id: "aontest1", settings: { ...SETTINGS, name: "Kaduna Fresh Juice" } }, 4);
    expect(renamed).toMatchObject({ ok: true, review: true, campaign: { status: "pending" } });
  });

  it("a turned-down campaign needs a reason, and editing it resubmits it", async () => {
    const kv = kvOf();
    await created(kv);
    expect(await adminAct(kv, { action: "reject", id: "aontest1" }, 2)).toMatchObject({ ok: false, status: 400 });
    expect(await adminAct(kv, { action: "reject", id: "aontest1", note: "Logo link is broken" }, 2)).toMatchObject({ ok: true, campaign: { status: "rejected", note: "Logo link is broken" } });
    const r = await sponsorAct(kv, A, { action: "update", id: "aontest1", settings: SETTINGS }, 3);
    expect(r.ok && r.campaign.status).toBe("pending");
    expect(r.ok && r.campaign.note).toBeUndefined();
  });

  it("withdraw is final", async () => {
    const kv = kvOf();
    await created(kv);
    expect(await sponsorAct(kv, A, { action: "withdraw", id: "aontest1" }, 2)).toMatchObject({ ok: true, campaign: { status: "ended" } });
    expect(await sponsorAct(kv, A, { action: "resume", id: "aontest1" }, 3)).toMatchObject({ ok: false, status: 409 });
    expect(await adminAct(kv, { action: "approve", id: "aontest1" }, 3)).toMatchObject({ ok: false });
  });

  it("the signed digest is the settings for edits and 'none' for the rest", () => {
    const v = validateSettings(SETTINGS);
    expect(v.ok && actionDigest({ action: "create", settings: SETTINGS })).toBe(v.ok && settingsDigest(v.settings));
    expect(actionDigest({ action: "pause", id: "x" })).toBe("none");
    expect(actionDigest({ action: "create", settings: {} })).toEqual({ error: expect.any(String) });
  });
});

describe("always-on signatures", () => {
  const msg = aonMessage("pause", "aontest1", 1_000_000, "none");
  const good = async (a: { message: string }) => a.message === msg;
  const base = { address: A, signature: "0xabc", timestamp: 1_000_000, action: "pause" as const, campaignId: "aontest1", digest: "none" };

  it("accepts a fresh signature once", async () => {
    const kv = kvOf();
    expect(await verifyAonSignature(kv, base, good, 1_000_000)).toBeNull();
    expect(await verifyAonSignature(kv, base, good, 1_000_000)).toBe("That request was already submitted.");
  });

  it("refuses a stale one, or one for another action", async () => {
    expect(await verifyAonSignature(kvOf(), base, good, 1_000_000 + SIG_WINDOW_MS + 1)).toMatch(/too long/);
    expect(await verifyAonSignature(kvOf(), { ...base, action: "withdraw" }, good, 1_000_000)).toMatch(/confirm/);
  });

  it("shares the report with a link the sponsor can turn off, even after the campaign ends", async () => {
    const kv = kvOf();
    await created(kv);
    await adminAct(kv, { action: "end", id: "aontest1" }, 150);
    const t = "abcdefghijklmnopqrstuv";
    const on = await sponsorAct(kv, A, { action: "share", id: "aontest1" }, 200, { newToken: t });
    expect(on).toMatchObject({ ok: true, campaign: { shareToken: t, status: "ended" } });
    expect(await kv.get(aonKeys.share(t))).toBe("aontest1");
    // Sharing again keeps the same link.
    const again = await sponsorAct(kv, A, { action: "share", id: "aontest1" }, 210, { newToken: "zzzzzzzzzzzzzzzzzzzzzz" });
    expect(again).toMatchObject({ ok: true, campaign: { shareToken: t } });
    // Someone else can't touch it.
    expect(await sponsorAct(kv, B, { action: "unshare", id: "aontest1" }, 220)).toMatchObject({ ok: false, status: 404 });
    const off = await sponsorAct(kv, A, { action: "unshare", id: "aontest1" }, 230);
    expect(off.ok && off.campaign.shareToken).toBeFalsy();
    expect(await kv.get(aonKeys.share(t))).toBeNull();
    expect((await getCampaign(kv, "aontest1"))?.shareToken).toBeUndefined();
  });

  it("makes share tokens that can't be guessed", () => {
    const a = newShareToken(), b = newShareToken();
    expect(a).toMatch(SHARE_RE);
    expect(a).not.toBe(b);
    expect(actionDigest({ action: "share", id: "aontest1" })).toBe("none");
  });
});
