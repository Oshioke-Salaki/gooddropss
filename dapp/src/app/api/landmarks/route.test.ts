import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { privateKeyToAccount } from "viem/accounts";
import { landmarkCreateMessage } from "@/lib/landmarks";

const store = new Map<string, unknown>();
const sets = new Map<string, Set<string>>();
const set = (k: string) => sets.get(k) ?? sets.set(k, new Set()).get(k)!;
const fake = {
  get: async (k: string) => store.get(k) ?? null,
  set: async (k: string, v: unknown) => { store.set(k, v); return "OK"; },
  sadd: async (k: string, m: string) => { set(k).add(m); return 1; },
  scard: async (k: string) => set(k).size,
  sismember: async (k: string, m: string) => (set(k).has(m) ? 1 : 0),
};
vi.mock("@/lib/redis", async (orig) => ({ ...(await orig<typeof import("@/lib/redis")>()), getRedis: () => fake }));
vi.mock("@/lib/identityRoot", () => ({ isVerifiedHuman: async () => true }));
let adminWallet = "";
vi.mock("@/lib/admins", () => ({ isAdminAddress: (a: string) => a?.toLowerCase() === adminWallet }));

const { POST } = await import("./route");

const player = privateKeyToAccount(`0x${"11".repeat(32)}`);
const admin = privateKeyToAccount(`0x${"22".repeat(32)}`);
const HERE = { lat: 10.4886, lng: 7.4691 };
let seq = 0;

async function suggest(over: { name?: string; lat?: number; lng?: number; from?: unknown; by?: typeof player } = {}) {
  const id = `t${++seq}-abcdefg`;
  const name = over.name ?? "Karji Junction";
  const lat = over.lat ?? HERE.lat + 0.001;
  const lng = over.lng ?? HERE.lng;
  const timestamp = Date.now();
  const by = over.by ?? player;
  const signature = await by.signMessage({ message: landmarkCreateMessage({ id, name, category: "junction", lat, lng, timestamp }) });
  const body = { id, name, category: "junction", lat, lng, timestamp, signature, ...("from" in over ? { from: over.from } : { from: HERE }) };
  const res = await POST(new NextRequest("http://x/api/landmarks", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => { store.clear(); sets.clear(); adminWallet = admin.address.toLowerCase(); });

describe("POST /api/landmarks: player suggestions", () => {
  it("queues a good suggestion made where the player is", async () => {
    const r = await suggest();
    expect(r.status).toBe(200);
    expect(r.body.landmark.status).toBe("pending");
  });

  it("needs the player's location, and the pin near it", async () => {
    expect((await suggest({ from: undefined })).body.error).toMatch(/Turn on your location/);
    expect((await suggest({ from: { lat: 20, lng: 0 } })).body.error).toMatch(/Turn on your location/);
    const far = await suggest({ lat: HERE.lat + 0.05 }); // about 5.5 km
    expect(far.status).toBe(400);
    expect(far.body.error).toMatch(/near where you are/);
  });

  it("turns down names that won't help other players", async () => {
    for (const name of ["Home", "Main gate", "Zaaaa", "Self"]) {
      const r = await suggest({ name });
      expect([name, r.status]).toEqual([name, 400]);
    }
  });

  it("refuses the map's opening spot for everyone, admins included", async () => {
    expect((await suggest({ lat: 20, lng: 0, from: { lat: 20, lng: 0 } })).status).toBe(400);
    expect((await suggest({ lat: 20, lng: 0, by: admin })).body.error).toMatch(/hadn't found the spot/);
  });

  it("leaves admins free to name places anywhere, live at once", async () => {
    const r = await suggest({ by: admin, lat: 6.5, lng: 3.4, from: undefined, name: "Main gate" });
    expect(r.status).toBe(200);
    expect(r.body.landmark.status).toBe("active");
  });
});
