import { describe, expect, it } from "vitest";
import { WRAPPED_TAGS, wrappedPost } from "./share";

describe("wrappedPost", () => {
  it("tags GoodDrops, Celo and GoodDollar, not GoodCash", () => {
    const post = wrappedPost("I found 284 drops on GoodDrops in 2026.");
    expect(post.startsWith("I found 284 drops on GoodDrops in 2026. ")).toBe(true);
    for (const tag of WRAPPED_TAGS) expect(post).toContain(tag);
    expect(post).toContain("@gooddropss @Celo @gooddollarorg");
    expect(post).not.toContain("@usegoodcash");
  });

  it("keeps the longest line plus its link inside 280 characters", () => {
    const post = wrappedPost("x".repeat(400));
    expect(post.length + 2 + 23).toBeLessThanOrEqual(280);
    expect(post).toContain("…");
    for (const tag of WRAPPED_TAGS) expect(post).toContain(tag);
  });
});
