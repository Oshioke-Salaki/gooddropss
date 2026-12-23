// Who may see and change our gas server.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { generatePrivateKey } from "viem/accounts";

const h = vi.hoisted(() => ({ admin: false, owner: false, saved: new Map<string, string>(), down: false }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/lib/adminAuth", () => ({ isAdminAuthed: async () => h.admin }));
vi.mock("@/lib/ownerOnly", () => ({ ownerOnly: async (error: string) => (h.owner ? null : NextResponse.json({ error }, { status: 403 })) }));
vi.mock("@/lib/redis", async (o) => ({
  ...(await o<typeof import("@/lib/redis")>()),
  getRedis: () => ({
    get: async (k: string) => { if (h.down) throw new Error("down"); return h.saved.get(k) ?? null; },
    set: async (k: string, v: string) => { if (h.down) throw new Error("down"); h.saved.set(k, v); },
    hgetall: async () => { if (h.down) throw new Error("down"); return null; },
  }),
}));
vi.mock("./chain", async (o) => ({ ...(await o<typeof import("./chain")>()), walletState: async () => ({ balance: 5n * 10n ** 18n, nonce: 0, baseFee: 1n }) }));

import * as admin from "@/app/api/admin/gas/route";
import * as cron from "@/app/api/cron/gas/route";
import { GET as isItOn } from "@/app/api/gas/send/route";
import { keys } from "@/lib/redis";

const req = (path: string, body?: unknown, headers = {}) => new NextRequest(`https://x.test${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers });
const A = "0x1111111111111111111111111111111111111111";
const pk = generatePrivateKey();
beforeEach(() => { Object.assign(h, { admin: false, owner: false, down: false }); h.saved.clear(); vi.unstubAllEnvs(); vi.stubEnv("GAS_WALLET_PRIVATE_KEY", pk); });

describe("the admin route", () => {
  it("shows nothing to anyone but an admin", async () => {
    expect((await admin.GET(req("/api/admin/gas"))).status).toBe(403);
    h.admin = true;
    const r = await admin.GET(req("/api/admin/gas"));
    const text = await r.text();
    expect(JSON.parse(text)).toMatchObject({ ready: true, celo: 5, level: "low", mode: { mode: "off" } });
    expect(text.toLowerCase()).not.toContain(pk.slice(2)); // never the key
  });
  it("only the owner changes the switch, and an admin password isn't enough", async () => {
    h.admin = true;
    expect((await admin.POST(req("/api/admin/gas", { mode: "everyone" }))).status).toBe(403);
    expect(h.saved.size).toBe(0);
    h.owner = true;
    expect((await admin.POST(req("/api/admin/gas", { mode: "testers", testers: ["nope"] }))).status).toBe(400);
    expect((await admin.POST(req("/api/admin/gas", { mode: "testers", testers: [A] }))).status).toBe(200);
    expect(JSON.parse(h.saved.get(keys.gwMode())!)).toEqual({ mode: "testers", share: 10, testers: [A] });
  });
  it("can't be switched on without a gas wallet, but can always be switched off", async () => {
    h.owner = true; vi.stubEnv("GAS_WALLET_PRIVATE_KEY", "");
    expect((await admin.POST(req("/api/admin/gas", { mode: "everyone" }))).status).toBe(409);
    expect((await admin.POST(req("/api/admin/gas", { mode: "off" }))).status).toBe(200);
  });
});

describe("is it on for this wallet?", () => {
  const on = async () => ((await (await isItOn(req(`/api/gas/send?address=${A}`))).json()) as { on: boolean }).on;
  it("no, until the owner says so; and no whenever we can't tell", async () => {
    expect(await on()).toBe(false);
    h.owner = true;
    await admin.POST(req("/api/admin/gas", { mode: "testers", testers: [A] }));
    expect(await on()).toBe(true);
    vi.stubEnv("GAS_WALLET_PRIVATE_KEY", ""); expect(await on()).toBe(false);
    vi.stubEnv("GAS_WALLET_PRIVATE_KEY", pk);
    await admin.POST(req("/api/admin/gas", { mode: "off" }));
    h.down = true; expect(await on()).toBe(false);
  });
});

describe("the clean-up job", () => {
  it("needs the cron secret, and is closed when there isn't one", async () => {
    vi.stubEnv("CRON_SECRET", ""); expect((await cron.GET(req("/api/cron/gas", undefined, { authorization: "Bearer " }))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "s3"); expect((await cron.GET(req("/api/cron/gas"))).status).toBe(401);
    expect(await (await cron.GET(req("/api/cron/gas", undefined, { authorization: "Bearer s3" }))).json()).toEqual({ ok: true, waiting: 0 });
  });
});
