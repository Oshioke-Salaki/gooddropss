import { describe, it, expect, vi, beforeEach } from "vitest";

const chain = vi.hoisted(() => ({ balance: 0n }));
vi.mock("@/lib/publicClient", () => ({
  publicClient: {
    getGasPrice: async () => 200_000_000_000n,           // 200 gwei
    getBalance: async () => chain.balance,
    readContract: async () => 0n,
  },
}));

import { DailyFreeLimitError, NotEnoughGasError, ensureGasAfterSponsor } from "./ensureGas";
import { friendlyClaimError, isFeeShortfall, DAILY_LIMIT_MESSAGE } from "./claimErrors";

const ADDR = "0x03b4555ee9c540ff9034cd608a4bfc03a991b146" as const;
const answer = (left: number | null, ok = true) =>
  vi.fn(async () => ({ ok, json: async () => ({ left }) }) as unknown as Response);

describe("ensureGasAfterSponsor: why a refused free send can't go ahead", () => {
  beforeEach(() => { chain.balance = 0n; vi.unstubAllGlobals(); });

  it("goes ahead without asking anything when the wallet can pay", async () => {
    chain.balance = 10n ** 18n;
    const f = answer(0); vi.stubGlobal("fetch", f);
    await expect(ensureGasAfterSponsor(ADDR)).resolves.toBeUndefined();
    expect(f).not.toHaveBeenCalled();
  });

  it("says today's free actions are used up when that's why", async () => {
    vi.stubGlobal("fetch", answer(0));
    await expect(ensureGasAfterSponsor(ADDR)).rejects.toBeInstanceOf(DailyFreeLimitError);
  });

  it("is a plain top-up when free actions are left (sponsorship was down instead)", async () => {
    vi.stubGlobal("fetch", answer(12));
    const e = await ensureGasAfterSponsor(ADDR).catch((x) => x);
    expect(e).toBeInstanceOf(NotEnoughGasError);
    expect(e).not.toBeInstanceOf(DailyFreeLimitError);
  });

  it("falls back to the top-up message when it can't tell", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const e = await ensureGasAfterSponsor(ADDR).catch((x) => x);
    expect(e).not.toBeInstanceOf(DailyFreeLimitError);
    expect(e).toBeInstanceOf(NotEnoughGasError);
  });
});

describe("daily limit wording", () => {
  it("maps to its own kind, in plain words", () => {
    const fe = friendlyClaimError(new DailyFreeLimitError());
    expect(fe.kind).toBe("dailyLimit");
    expect(fe.message).toBe(DAILY_LIMIT_MESSAGE);
    expect(fe.message).not.toMatch(/celo|gas|fee|sponsor/i);
    expect(isFeeShortfall(fe.kind)).toBe(true);
  });

  it("leaves the ordinary shortfall as it was", () => {
    const fe = friendlyClaimError(new NotEnoughGasError());
    expect(fe.kind).toBe("gas");
    expect(isFeeShortfall(fe.kind)).toBe(true);
  });
});
