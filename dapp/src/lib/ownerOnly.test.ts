import { beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "0xb2914810724fe2fb871960eb200dea427854b1c7", SENDER = "0xad0e3ffae25c836935a99289aaf2362ac7ad6584";
const LINKED = `0x${"1".repeat(40)}`, ROOT = `0x${"2".repeat(40)}`, PLAYER = `0x${"3".repeat(40)}`;
const s = vi.hoisted(() => ({ authed: true, who: null as string | null, down: false }));
vi.mock("@/lib/adminAuth", () => ({ isAdminAuthed: async () => s.authed }));
vi.mock("@/lib/redis", () => ({ getRedis: () => ({}) }));
vi.mock("@/lib/walletSession", () => ({ sessionAddress: async () => s.who }));
vi.mock("@/lib/identityRoot", () => ({
  resolveIdentityRootStrict: async (a: string) => { if (s.down) throw new Error("down"); return [OWNER, LINKED].includes(a.toLowerCase()) ? ROOT : a.toLowerCase(); },
}));
import { canLookUp, moneyViewer, ownerOnly, playerChecker } from "./ownerOnly";

const status = (r: unknown) => (r instanceof Response ? r.status : "ok");
beforeEach(() => { s.authed = true; s.who = null; s.down = false; });

describe("who can open the money pages", () => {
  it.each([[OWNER, "ok", "ok"], [SENDER, 403, "ok"], [PLAYER, 403, 403], [null, 403, 403]])("%s", async (who, change, see) => {
    s.who = who;
    expect(status((await ownerOnly("no")) ?? "go")).toBe(change);
    expect(status(await moneyViewer())).toBe(see);
    expect(status(await playerChecker())).toBe(see);
  });
  it("needs the admin password too", async () => {
    s.authed = false; s.who = SENDER;
    expect(status(await playerChecker())).toBe(401);
  });
});

describe("the owner's own money", () => {
  it("is hidden from the other admin, whichever of the owner's wallets they paste", async () => {
    for (const a of [OWNER, OWNER.toUpperCase().replace("0X", "0x"), LINKED, ROOT]) expect(await canLookUp(SENDER, a)).toBe(false);
    expect(await canLookUp(SENDER, PLAYER)).toBe(true);
    expect(await canLookUp(SENDER, SENDER)).toBe(true);
  });
  it("is open to the owner", async () => { expect(await canLookUp(OWNER, OWNER)).toBe(true); });
  it("stays hidden when the chain can't be read", async () => {
    s.down = true;
    await expect(canLookUp(SENDER, LINKED)).rejects.toThrow();
  });
});
