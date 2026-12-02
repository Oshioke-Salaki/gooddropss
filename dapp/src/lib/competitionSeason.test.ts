import { describe, expect, it } from "vitest";
import { COMP_DEFAULT, REF_COMP_DEFAULT, coveredReferralSlots, compPhase, refCompPhase } from "./competition";
import { INVITE_BONUS_DEFAULT } from "./inviteBonus";

const G = 10n ** 18n;

describe("season defaults", () => {
  it("points prizes add up to exactly the pot", () => {
    const sum = COMP_DEFAULT.tiers.reduce((s, g) => s + BigInt(g), 0n);
    expect(sum * G).toBe(BigInt(COMP_DEFAULT.potWei));
  });

  it("referral pot covers whole referrals and never more than it holds", () => {
    const slots = coveredReferralSlots(REF_COMP_DEFAULT);
    expect(BigInt(slots) * BigInt(REF_COMP_DEFAULT.perReferralWei)).toBeLessThanOrEqual(BigInt(REF_COMP_DEFAULT.potWei));
    expect(BigInt(slots + 1) * BigInt(REF_COMP_DEFAULT.perReferralWei)).toBeGreaterThan(BigInt(REF_COMP_DEFAULT.potWei));
  });

  it("the points season and the GoodCash invite bonus share one window, and the phases follow it", () => {
    expect(INVITE_BONUS_DEFAULT.startsAt).toBe(COMP_DEFAULT.startsAt);
    expect(INVITE_BONUS_DEFAULT.endsAt).toBe(COMP_DEFAULT.endsAt);
    const { startsAt, endsAt } = COMP_DEFAULT;
    expect(compPhase(COMP_DEFAULT, startsAt - 1)).toBe("upcoming");
    expect(compPhase(COMP_DEFAULT, startsAt)).toBe("live");
    expect(compPhase(COMP_DEFAULT, endsAt)).toBe("ended");
    expect(refCompPhase(REF_COMP_DEFAULT, REF_COMP_DEFAULT.startsAt, 0)).toBe("live");
    expect(refCompPhase(REF_COMP_DEFAULT, REF_COMP_DEFAULT.startsAt, coveredReferralSlots(REF_COMP_DEFAULT))).toBe("ended");
  });

  it("December runs to the end of Fri 11 Dec, Nigeria time", () => {
    expect(COMP_DEFAULT.endsAt).toBe(Math.floor(Date.parse("2026-12-12T00:00:00+01:00") / 1000));
    expect(COMP_DEFAULT.tiers).toHaveLength(10);
  });

  it("season ids are unique per window, so a new season starts clean", () => {
    expect(new Set([COMP_DEFAULT.id, REF_COMP_DEFAULT.id, INVITE_BONUS_DEFAULT.id]).size).toBe(3);
  });
});

describe("podium keeps the race alive", () => {
  it("does not end early when the pot is spent, only at endsAt", () => {
    const cfg = { ...REF_COMP_DEFAULT, podium: [50_000, 30_000, 20_000] };
    const slots = coveredReferralSlots(cfg);
    expect(refCompPhase(cfg, cfg.startsAt, slots)).toBe("live");
    expect(refCompPhase(cfg, cfg.endsAt, slots)).toBe("ended");
    expect(refCompPhase({ ...cfg, podium: [] }, cfg.startsAt, slots)).toBe("ended");
  });
});
