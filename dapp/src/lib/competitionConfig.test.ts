import { describe, expect, it, vi } from "vitest";
import type { Redis } from "@upstash/redis";

const fake = (o: { get: () => Promise<unknown>; set?: (k: string, v: unknown) => Promise<unknown> }) =>
  ({ set: vi.fn(async () => "OK"), ...o }) as unknown as Redis & { set: ReturnType<typeof vi.fn> };
const down = async () => { throw new Error("storage down"); };

describe("race settings when storage fails", () => {
  it("reading keeps the last race seen instead of falling back to an old one", async () => {
    vi.resetModules();
    const { getCompConfig } = await import("./competition");
    expect((await getCompConfig(fake({ get: async () => ({ id: "race-2" }) }))).id).toBe("race-2");
    expect((await getCompConfig(fake({ get: down }))).id).toBe("race-2");
  });
  it("saving refuses rather than overwriting the live race", async () => {
    vi.resetModules();
    const { setCompConfig } = await import("./competition");
    const r = fake({ get: down });
    await expect(setCompConfig(r, { shopDayPoints: 1 })).rejects.toThrow();
    expect(r.set).not.toHaveBeenCalled();
  });
});
