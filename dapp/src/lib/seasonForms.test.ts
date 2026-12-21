import { describe, expect, it } from "vitest";
import {
  checkAnswers, cleanHandle, cleanText, formWindow, normalizePostUrl, postId, parseContentEntries, parseFeedbackEntry,
  CONTENT_CLOSES, FEEDBACK_CLOSES, SEASON_FORMS_OPEN,
} from "./seasonForms";

describe("formWindow", () => {
  it("is soon before 10 am on 12 Dec, open until the close, then closed", () => {
    expect(formWindow(FEEDBACK_CLOSES, SEASON_FORMS_OPEN - 1)).toBe("soon");
    expect(formWindow(FEEDBACK_CLOSES, SEASON_FORMS_OPEN)).toBe("open");
    expect(formWindow(FEEDBACK_CLOSES, FEEDBACK_CLOSES)).toBe("open");
    expect(formWindow(FEEDBACK_CLOSES, FEEDBACK_CLOSES + 1)).toBe("closed");
  });
  it("closes feedback at 6 pm WAT on 21 Dec and content on 30 Dec", () => {
    expect(new Date(FEEDBACK_CLOSES * 1000).toISOString()).toBe("2026-12-21T17:00:00.000Z");
    expect(new Date(CONTENT_CLOSES * 1000).toISOString()).toBe("2026-12-30T22:59:59.000Z");
    expect(new Date(SEASON_FORMS_OPEN * 1000).toISOString()).toBe("2026-12-12T09:00:00.000Z");
  });
});

describe("cleanText", () => {
  it("trims, collapses spaces, drops control characters and caps length", () => {
    expect(cleanText("  hi \u0007 there  ")).toBe("hi there");
    expect(cleanText("a\n\n\n\nb")).toBe("a\n\nb");
    expect(cleanText("x".repeat(700)).length).toBe(600);
    expect(cleanText(42)).toBe("");
  });
});

describe("checkAnswers", () => {
  const good = { why: "It's fun", stop: "Drops too far", add: "More drops", withdrawn: "yes", heard: "friend" };
  it("accepts a full player answer and drops unknown fields", () => {
    const r = checkAnswers("player", { ...good, junk: "x" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.answers).toEqual(good);
  });
  it("rejects a missing required answer", () => {
    const r = checkAnswers("player", { ...good, why: " " });
    expect(r.ok).toBe(false);
  });
  it("rejects a choice that isn't on the list", () => {
    expect(checkAnswers("player", { ...good, withdrawn: "maybe" }).ok).toBe(false);
  });
  it("rejects answers that are too short", () => {
    expect(checkAnswers("player", { ...good, add: "ok" }).ok).toBe(false);
  });
  it("lets optional questions be skipped", () => {
    expect(good).not.toHaveProperty("confusing");
    expect(checkAnswers("player", good).ok).toBe(true);
  });
  it("handles a body that isn't an object", () => {
    expect(checkAnswers("player", null).ok).toBe(false);
  });
});

describe("postId", () => {
  it("is the same for one post under any name", () => {
    expect(postId(normalizePostUrl("https://x.com/a/status/123")!)).toBe("123");
    expect(postId(normalizePostUrl("https://twitter.com/b/status/123?s=20")!)).toBe("123");
  });
});

describe("normalizePostUrl", () => {
  it("makes X and Twitter links the same, without tracking", () => {
    expect(normalizePostUrl("https://twitter.com/a/status/123?s=20")).toBe("https://x.com/a/status/123");
    expect(normalizePostUrl("x.com/a/status/123/")).toBe("https://x.com/a/status/123");
    expect(normalizePostUrl("https://mobile.twitter.com/a/status/123#x")).toBe("https://x.com/a/status/123");
  });
  it("takes X posts only, not TikTok or Instagram", () => {
    expect(normalizePostUrl("https://www.tiktok.com/@me/video/7451")).toBeNull();
    expect(normalizePostUrl("https://vm.tiktok.com/ZMabc/")).toBeNull();
    expect(normalizePostUrl("https://www.instagram.com/reel/Cxyz/?igsh=1")).toBeNull();
    expect(normalizePostUrl("https://x.com/i/status/123")).toBe("https://x.com/i/status/123");
    expect(normalizePostUrl("https://x.com/a/status/123/photo/1")).toBe("https://x.com/a/status/123");
  });
  it("rejects profiles, other sites and junk", () => {
    expect(normalizePostUrl("https://x.com/gooddropss")).toBeNull();
    expect(normalizePostUrl("https://instagram.com/someone")).toBeNull();
    expect(normalizePostUrl("https://evil.com/x.com/a/status/1")).toBeNull();
    expect(normalizePostUrl("not a link")).toBeNull();
    expect(normalizePostUrl(5)).toBeNull();
  });
});

describe("cleanHandle", () => {
  it("accepts @name, name and profile links", () => {
    expect(cleanHandle("@gooddropss")).toBe("gooddropss");
    expect(cleanHandle(" gooddropss ")).toBe("gooddropss");
    expect(cleanHandle("https://x.com/gooddropss")).toBe("gooddropss");
  });
  it("rejects invalid handles", () => {
    expect(cleanHandle("has space")).toBeNull();
    expect(cleanHandle("a".repeat(16))).toBeNull();
    expect(cleanHandle("")).toBeNull();
  });
});

describe("stored entries", () => {
  it("parses strings and objects, skipping bad rows", () => {
    const e = { id: "a1", category: "video", url: "https://x.com/a/status/1", handle: "a", wallet: "0x", username: "a", ts: 1 };
    expect(parseContentEntries([JSON.stringify(e), e, "{bad", { id: 1 }])).toHaveLength(2);
    expect(parseContentEntries(null)).toEqual([]);
  });
  it("parses a feedback entry or returns null", () => {
    expect(parseFeedbackEntry({ kind: "player", answers: {} })).not.toBeNull();
    expect(parseFeedbackEntry("{bad")).toBeNull();
    expect(parseFeedbackEntry({ kind: "other", answers: {} })).toBeNull();
  });
});

describe("feedback slots", () => {
  it("keeps a person's first answer in the plain slot and numbers the rest", async () => {
    const { feedbackField, personOfField, FEEDBACK_PER_PERSON } = await import("./seasonForms");
    const root = "0xabc0000000000000000000000000000000000001";
    expect(feedbackField(root, 1)).toBe(root);
    expect(feedbackField(root, 2)).toBe(`${root}#2`);
    expect(personOfField(feedbackField(root, 7))).toBe(root);
    expect(personOfField(root)).toBe(root);
    expect(FEEDBACK_PER_PERSON).toBeGreaterThan(1);
  });
});
