import { afterEach, describe, expect, it, vi } from "vitest";

async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import("./partner");
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("partners", () => {
  it("offers GoodCash by default and Moonshard when its key is set, Moonshard keeping its old id", async () => {
    const p = await load({ NEXT_PUBLIC_PARTNER_MAGIC_KEY: "pk_live_moon", NEXT_PUBLIC_PARTNER_NAME: "Moonshard" });
    expect(p.PARTNERS.map((x) => [x.id, x.connectorId])).toEqual([
      ["moonshard", "magic-partner"],
      ["goodcash", "magic-partner-goodcash"],
      ["goodbuild", "magic-partner-goodbuild"],
    ]);
    expect(p.partnerById("goodcash")?.verb).toBe("use");
    expect(p.partnerById("goodbuild")?.name).toBe("GoodBuildIt");
    expect(p.partnerById("goodbuild")?.url).toBe("https://goodbuildit.xyz");
    expect(p.partnerById("goodbuild")?.sponsor).toBe(false);
  });

  it("GoodCash and GoodBuildIt can each be switched off without a code change", async () => {
    let p = await load({ NEXT_PUBLIC_PARTNER_MAGIC_KEY: "", NEXT_PUBLIC_GOODCASH_SIGNIN: "0" });
    expect(p.PARTNERS.map((x) => x.id)).toEqual(["goodbuild"]);
    vi.unstubAllEnvs();
    p = await load({ NEXT_PUBLIC_PARTNER_MAGIC_KEY: "", NEXT_PUBLIC_GOODCASH_SIGNIN: "0", NEXT_PUBLIC_GOODBUILD_SIGNIN: "0" });
    expect(p.PARTNERS).toEqual([]);
  });

  it("GoodBuildIt sponsorship is off until switched on", async () => {
    const p = await load({ NEXT_PUBLIC_GOODBUILD_SPONSOR: "1" });
    expect(p.partnerById("goodbuild")?.sponsor).toBe(true);
  });

  it("recognises every Magic wallet, including a partner no longer offered", async () => {
    const p = await load();
    expect(p.isMagicConnector("magic")).toBe(true);
    expect(p.isMagicConnector("magic-partner")).toBe(true);
    expect(p.isMagicConnector("magic-partner-goodcash")).toBe(true);
    expect(p.isMagicConnector("walletConnect")).toBe(false);
    expect(p.isMagicConnector(undefined)).toBe(false);
  });

  it("remembers which partner door someone used, reading the older plain value as Moonshard", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    const p = await load({ NEXT_PUBLIC_PARTNER_MAGIC_KEY: "pk_live_moon" });
    p.rememberLogin("partner:goodcash");
    expect(p.lastPartner()?.id).toBe("goodcash");
    store.set("gd:lastLogin", "partner");
    expect(p.lastPartner()?.id).toBe("moonshard");
    p.rememberLogin("gooddrops");
    expect(p.lastPartner()).toBeUndefined();
    p.rememberLogin("partner:gone");
    expect(p.lastPartner()).toBeUndefined();
  });
});
