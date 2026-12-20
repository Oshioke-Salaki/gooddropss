import { afterEach, describe, expect, it, vi } from "vitest";
import { musicWanted, readMusicMuted, writeMusicMuted } from "./music";

describe("musicWanted", () => {
  it("plays on a story card in the foreground", () => {
    expect(musicWanted({ muted: false, visible: true, slide: "found" })).toBe(true);
  });
  it("stays quiet when turned off, in the background, or on the rating card", () => {
    expect(musicWanted({ muted: true, visible: true, slide: "found" })).toBe(false);
    expect(musicWanted({ muted: false, visible: false, slide: "found" })).toBe(false);
    expect(musicWanted({ muted: false, visible: true, slide: "rate" })).toBe(false);
  });
});

describe("the on/off choice", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is remembered", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    expect(readMusicMuted()).toBe(false);
    writeMusicMuted(true);
    expect(readMusicMuted()).toBe(true);
    writeMusicMuted(false);
    expect(readMusicMuted()).toBe(false);
  });

  it("defaults to on when storage is blocked", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    expect(readMusicMuted()).toBe(false);
    expect(() => writeMusicMuted(true)).not.toThrow();
  });
});
