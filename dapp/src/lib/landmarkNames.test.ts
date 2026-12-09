import { describe, it, expect } from "vitest";
import { landmarkNameProblem, nameProblemHint, isRenameReason, RENAME_COPY, RENAME_REASONS } from "@/lib/landmarkNames";

describe("landmarkNameProblem", () => {
  it("passes real place names, including short and local ones", () => {
    for (const n of [
      "Kaduna State Polytechnic", "Karji junction", "Faculty of Computing FULAFIA", "Wadata, Makurdi",
      "KASU", "NKST", "Nsuk", "Uniuyo", "Suleja", "Mai Nima Estate", "Phase 2, Army estate kurudu",
      "No DD33 Zambia Crescent, Barnawa", "Behind Barnawa Market", "St Augustine Church, Makurdi",
      "Tanko filling station maraba", "WARKOP BOS", "Manuu Campus", "200 Level LR besides AFIT Mosque",
      "Ahmadu Bello Stadium", "Shalloom estate",
    ]) expect([n, landmarkNameProblem(n)]).toEqual([n, null]);
  });

  it("asks which one when a name could be anywhere", () => {
    for (const n of ["Main gate", "School", "Market", "Central mosque", "Front of school", "On the main road", "My location and name", "Hostel"])
      expect(landmarkNameProblem(n)).toBe("vague");
  });

  it("spots someone's home", () => {
    for (const n of ["Home", "my house", "Residence", "Near my house", "our home"]) expect(landmarkNameProblem(n)).toBe("home");
  });

  it("spots names that say nothing", () => {
    for (const n of ["Self", "me", "Zaaaa", "Ttt", "GGG", "xx", "19", "A1", "Behind lorem", "test2", "39F7+RWM Idogwari", "   "])
      expect([n, landmarkNameProblem(n)]).toEqual([n, "unclear"]);
  });

  it("ignores case, punctuation and extra spaces", () => {
    expect(landmarkNameProblem("  MAIN   gate!! ")).toBe("vague");
    expect(landmarkNameProblem("H.O.M.E")).toBe(null); // letters split by dots read as initials, not a word
  });
});

describe("nameProblemHint", () => {
  it("is empty for a good name and plain words otherwise", () => {
    expect(nameProblemHint("Karji junction")).toBe("");
    expect(nameProblemHint("Main gate")).toMatch(/many places called “Main gate”/);
    expect(nameProblemHint("Home")).toMatch(/nearest street, junction or building/);
    expect(nameProblemHint("Zaaaa")).toMatch(/name people around there use/);
  });
});

describe("rename reasons", () => {
  it("accepts only the known reasons", () => {
    for (const r of RENAME_REASONS) expect(isRenameReason(r)).toBe(true);
    expect(isRenameReason("rude")).toBe(false);
    expect(isRenameReason(null)).toBe(false);
  });
  it("every reason has a title and quotes the old name in its body", () => {
    for (const r of RENAME_REASONS) {
      expect(RENAME_COPY[r].title.length).toBeGreaterThan(0);
      expect(RENAME_COPY[r].body("Dd19")).toContain("“Dd19”");
    }
  });
});
