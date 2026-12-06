import { describe, it, expect } from "vitest";
import { matchQuality, normalizeQuery, searchBoard } from "./boardSearch";

const board = [
  { root: "0xaaa1000000000000000000000000000000000001", username: "Abuammar", rank: 3 },
  { root: "0xbbb2000000000000000000000000000000000002", username: "samuel", rank: 4 },
  { root: "0xccc3000000000000000000000000000000000003", username: "Abu", rank: 10 },
  { root: "0xddd4000000000000000000000000000000000004", username: "Habu", rank: 20 },
  { root: "0xeee5000000000000000000000000000000000005", username: null, rank: 30 },
];

describe("normalizeQuery", () => {
  it("trims, lower-cases and drops a leading @", () => {
    expect(normalizeQuery("  @Abu ")).toBe("abu");
    expect(normalizeQuery("@@samuel")).toBe("samuel");
    expect(normalizeQuery("   ")).toBe("");
    expect(normalizeQuery("@ ")).toBe("");
  });
});

describe("searchBoard", () => {
  it("an empty search leaves the board as it is", () => {
    expect(searchBoard(board, "")).toBe(board);
  });
  it("ignores case", () => {
    expect(searchBoard(board, "SAMUEL".toLowerCase()).map((e) => e.username)).toEqual(["samuel"]);
  });
  it("puts the exact name first, then names starting with it, then names containing it", () => {
    expect(searchBoard(board, "abu").map((e) => e.username)).toEqual(["Abu", "Abuammar", "Habu"]);
  });
  it("keeps board order within the same kind of match", () => {
    expect(searchBoard(board, "a").map((e) => e.username)).toEqual(["Abuammar", "Abu", "samuel", "Habu"]);
  });
  it("finds a player without a username by the start of their address", () => {
    expect(searchBoard(board, "0xeee5").map((e) => e.rank)).toEqual([30]);
  });
  it("needs a few characters before matching addresses", () => {
    expect(matchQuality(board[4], "0x")).toBeNull();
    expect(matchQuality(board[4], "0xe")).toBeNull();
  });
  it("returns nothing when nobody matches", () => {
    expect(searchBoard(board, "zzz")).toEqual([]);
  });
});
