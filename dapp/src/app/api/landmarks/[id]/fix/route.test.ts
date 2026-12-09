import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { Landmark } from "@/types";

// In-memory stand-in for the few Redis calls the route makes.
const store = new Map<string, unknown>();
const sets = new Map<string, Set<string>>();
const fake = {
  get: async (k: string) => store.get(k) ?? null,
  set: async (k: string, v: unknown) => { store.set(k, v); return "OK"; },
  del: async (k: string) => { store.delete(k); return 1; },
  srem: async (k: string, m: string) => { sets.get(k)?.delete(m); return 1; },
};
let sessionWallet: string | null = null;
vi.mock("@/lib/redis", async (orig) => ({ ...(await orig<typeof import("@/lib/redis")>()), getRedis: () => fake }));
vi.mock("@/lib/walletSession", () => ({ sessionAddress: async () => sessionWallet }));

const { POST } = await import("./route");

const OWNER = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const ID = "abc123-xyz7890";

function seed(over: Partial<Landmark> = {}) {
  const l: Landmark = {
    id: ID, name: "Richard", category: "landmark", lat: 10.4886, lng: 7.4691,
    createdBy: OWNER, createdAt: 1, updatedAt: 1, status: "active",
    renameAsk: { reason: "person", at: 1 }, ...over,
  };
  store.set(`gd:landmark:${ID}`, JSON.stringify(l));
  sets.set("gd:landmarks:index", new Set([ID]));
}
const call = (body: unknown) =>
  POST(new NextRequest(`http://x/api/landmarks/${ID}/fix`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: ID }) });
const saved = () => JSON.parse(store.get(`gd:landmark:${ID}`) as string) as Landmark;

beforeEach(() => { store.clear(); sets.clear(); sessionWallet = OWNER; seed(); });

describe("POST /api/landmarks/[id]/fix", () => {
  it("renames the owner's flagged place and stops asking", async () => {
    const res = await call({ action: "rename", name: "  Karji   Junction " });
    expect(res.status).toBe(200);
    expect(saved().name).toBe("Karji Junction");
    expect(saved().renameAsk).toBeUndefined();
    expect(saved().createdBy).toBe(OWNER);
  });

  it("removes it when the owner says so", async () => {
    const res = await call({ action: "remove" });
    expect((await res.json()).gone).toBe(true);
    expect(store.has(`gd:landmark:${ID}`)).toBe(false);
    expect(sets.get("gd:landmarks:index")?.has(ID)).toBe(false);
  });

  it("needs a wallet session", async () => {
    sessionWallet = null;
    const res = await call({ action: "rename", name: "Karji Junction" });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("no_session");
    expect(saved().name).toBe("Richard");
  });

  it("refuses anyone but the person who added it", async () => {
    sessionWallet = OTHER;
    expect((await call({ action: "rename", name: "Karji Junction" })).status).toBe(403);
    expect((await call({ action: "remove" })).status).toBe(403);
    expect(saved().name).toBe("Richard");
  });

  it("changes nothing on a place that wasn't asked about", async () => {
    seed({ renameAsk: undefined });
    await call({ action: "remove" });
    await call({ action: "rename", name: "Karji Junction" });
    expect(saved().name).toBe("Richard");
  });

  it("turns down names that still don't help, the same name, and bad lengths", async () => {
    for (const name of ["Home", "Main gate", "Zaaaa", "richard", "x", "a".repeat(60)]) {
      const res = await call({ action: "rename", name });
      expect([name, res.status]).toEqual([name, 400]);
    }
    expect(saved().name).toBe("Richard");
  });

  it("is a calm no-op when the place is already gone", async () => {
    store.clear();
    const res = await call({ action: "rename", name: "Karji Junction" });
    expect(res.status).toBe(200);
    expect((await res.json()).gone).toBe(true);
  });
});
