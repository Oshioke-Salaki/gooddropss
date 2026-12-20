// When and how Wrapped is offered: the "your Wrapped is ready" popup on the
// map, and the lasting entries in the wallet panel and on the profile.
import { WRAPPED_YEAR } from "./stats";

/** Wrapped is offered from 1 Dec until 1 Feb of the next year. */
export const WRAPPED_FROM = Date.UTC(WRAPPED_YEAR, 11, 1);
export const WRAPPED_UNTIL = Date.UTC(WRAPPED_YEAR + 1, 1, 1);

export function wrappedSeason(now: number): boolean {
  return now >= WRAPPED_FROM && now < WRAPPED_UNTIL;
}

/** One key per year: closing or opening the popup once retires it for good. */
export const promptSeenKey = (year = WRAPPED_YEAR) => `gd_wrapped_prompt_seen_${year}`;

export function promptSeen(): boolean {
  try { return localStorage.getItem(promptSeenKey()) === "1"; } catch { return false; }
}

export function markPromptSeen(): void {
  try { localStorage.setItem(promptSeenKey(), "1"); } catch { /* private mode */ }
}
