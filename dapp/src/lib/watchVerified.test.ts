import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WATCH_EVERY_MS, watchVerified } from "./watchVerified";

function page() {
  const on = new Set<() => void>();
  return {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: string, f: () => void) => void on.add(f),
    removeEventListener: (_: string, f: () => void) => void on.delete(f),
    show(v: DocumentVisibilityState) { this.visibilityState = v; on.forEach((f) => f()); },
    listeners: on,
  };
}
const tick = (n = 1) => vi.advanceTimersByTimeAsync(WATCH_EVERY_MS * n);

describe("waiting for a face scan to go through", () => {
  let p: ReturnType<typeof page>;
  const start = (check: () => Promise<boolean>, yes: () => void) => watchVerified(check, yes, p as never);
  beforeEach(() => { vi.useFakeTimers(); p = page(); });
  afterEach(() => { vi.useRealTimers(); });

  it("carries on once, by itself, then stops asking", async () => {
    const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true), yes = vi.fn();
    start(check, yes);
    await tick(); expect(yes).not.toHaveBeenCalled();
    await tick(5); expect(yes).toHaveBeenCalledTimes(1); expect(check).toHaveBeenCalledTimes(2);
    expect(p.listeners.size).toBe(0);
  });
  it("asks nothing while hidden, and at once on return", async () => {
    const check = vi.fn().mockResolvedValue(true), yes = vi.fn();
    start(check, yes);
    p.show("hidden"); await tick(3); expect(check).not.toHaveBeenCalled();
    p.show("visible"); await vi.advanceTimersByTimeAsync(0); expect(yes).toHaveBeenCalledTimes(1);
  });
  it("keeps going after a network blip", async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(true), yes = vi.fn();
    start(check, yes); await tick(2); expect(yes).toHaveBeenCalledTimes(1);
  });
  it("says nothing after it's stopped, even with an answer on the way", async () => {
    let answer!: (v: boolean) => void; const yes = vi.fn();
    const stop = start(() => new Promise((r) => { answer = r; }), yes);
    await tick(); stop(); answer(true); await tick(2); expect(yes).not.toHaveBeenCalled();
  });
});
