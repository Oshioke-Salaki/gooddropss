import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

describe("fetchWrapped", () => {
  it("asks once per person, however many buttons warm it", async () => {
    const f = vi.fn(() => ok({ stats: { year: 2026 }, words: { persona: "x" } }));
    vi.stubGlobal("fetch", f);
    const { fetchWrapped, prefetchWrapped } = await import("./client");
    prefetchWrapped("0xABC0000000000000000000000000000000000001");
    const r = await fetchWrapped("0xabc0000000000000000000000000000000000001");
    expect(r.kind).toBe("ready");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("reports empty years", async () => {
    vi.stubGlobal("fetch", vi.fn(() => ok({ empty: true })));
    const { fetchWrapped } = await import("./client");
    expect((await fetchWrapped("0x0000000000000000000000000000000000000002")).kind).toBe("empty");
  });

  it("forgets a failure so Try again really asks again", async () => {
    const f = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(new Response("{}", { status: 503 })))
      .mockImplementationOnce(() => ok({ stats: {}, words: {} }));
    vi.stubGlobal("fetch", f);
    const { fetchWrapped } = await import("./client");
    const a = "0x0000000000000000000000000000000000000003";
    expect((await fetchWrapped(a)).kind).toBe("error");
    await Promise.resolve();
    expect((await fetchWrapped(a)).kind).toBe("ready");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("treats a dropped connection as an error", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const { fetchWrapped } = await import("./client");
    expect((await fetchWrapped("0x0000000000000000000000000000000000000004")).kind).toBe("error");
  });
});
