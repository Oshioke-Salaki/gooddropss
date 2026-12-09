// Is a place name useful to the next player? A place is only worth having on
// the map if someone who has never met you can find it by its name.
//
// The check catches what a machine can be sure of: names that could be anywhere
// ("Home", "Main gate"), test words and keyboard noise. A person's name can't be
// told apart from a real place by rule, so admins flag those by hand
// (Landmark.renameAsk) and the person who added it is asked for a better one.

import type { LandmarkRenameReason } from "@/types";

/** Names that, on their own, could be anywhere on the map. */
const VAGUE = new Set([
  "my location", "location", "my location and name", "my place", "place", "spot", "my spot", "area",
  "school", "my school", "college", "campus", "university", "hostel", "my hostel",
  "market", "church", "mosque", "central mosque", "office", "shop", "my shop",
  "junction", "roundabout", "gate", "main gate", "front of school", "back of school",
  "street", "my street", "road", "main road", "on the main road", "bus stop", "park",
]);
/** Someone's own home. */
const HOME = new Set(["home", "my home", "house", "my house", "our house", "residence", "my residence"]);
/** Words that name nothing. */
const EMPTY = new Set(["here", "me", "self", "myself", "test", "testing", "lorem", "lorem ipsum", "nothing", "none", "unknown", "nil"]);

export const RENAME_REASONS: LandmarkRenameReason[] = ["person", "home", "vague", "unclear"];

export function isRenameReason(v: unknown): v is LandmarkRenameReason {
  return typeof v === "string" && (RENAME_REASONS as string[]).includes(v);
}

/** Copy for each reason, shared by the server's refusals and the rename sheet. */
export const RENAME_COPY: Record<LandmarkRenameReason, { title: string; body: (name: string) => string }> = {
  person: {
    title: "Looks like a person's name",
    body: (n) => `Other players won't know who “${n}” is. What do people around there call the spot?`,
  },
  home: {
    title: "Looks like someone's home",
    body: (n) => `“${n}” is hard to find for anyone who hasn't been there. Name the nearest street, junction or building people know.`,
  },
  vague: {
    title: "Could be anywhere",
    body: (n) => `There are many places called “${n}”. Add which one, like “FULAFIA Main Gate”.`,
  },
  unclear: {
    title: "Hard to understand",
    body: (n) => `Other players won't know what “${n}” means. Use the name people around there use.`,
  },
};

/**
 * Why this name won't help other players, or null when it's fine. Callers have
 * already applied the length limits.
 */
export function landmarkNameProblem(name: string): LandmarkRenameReason | null {
  const n = name.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
  if (!n) return "unclear";
  if (HOME.has(n)) return "home";
  if (VAGUE.has(n)) return "vague";
  if (EMPTY.has(n)) return "unclear";
  const letters = n.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return "unclear";                      // "19", "A1"
  if (/^(\p{L})\1+$/u.test(letters)) return "unclear";            // "ttt": one letter repeated
  if (/(\p{L})\1{3,}/u.test(letters)) return "unclear";           // "Zaaaa": four of one letter in a row
  if (/^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{0,3}\b/i.test(name.trim())) return "unclear"; // a plus code
  if (/\b(lorem|ipsum|asdf|qwerty|test\d*)\b/.test(n)) return "unclear";
  if (/\b(my|our) (house|home|location|place|room|crib)\b/.test(n)) return "home";
  return null;
}

/** The sentence shown under the name field when the check fails. */
export function nameProblemHint(name: string): string {
  const why = landmarkNameProblem(name);
  if (!why) return "";
  if (why === "home") return "That's hard for other players to find. Name the nearest street, junction or building people know.";
  if (why === "vague") return `There are many places called “${name.trim()}”. Add which one, like “FULAFIA Main Gate”.`;
  return "Use the name people around there use, so other players can find it.";
}
