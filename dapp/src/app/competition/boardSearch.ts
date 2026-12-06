// Finding players on a competition board by username (or wallet address).
// Pure, so the rules are tested on their own; BoardList does the rendering.

/** What the player typed, made comparable: trimmed, lower case, no leading "@". */
export function normalizeQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, "").trim();
}

/** How well one board entry matches: 0 exact name, 1 name starts with it, 2 name contains it, 3 address; null no match. */
export function matchQuality(e: { root: string; username: string | null }, q: string): number | null {
  if (!q) return null;
  const name = e.username?.toLowerCase() ?? "";
  if (name) {
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.includes(q)) return 2;
  }
  // An address search needs "0x" and a couple more characters, so typing "0"
  // doesn't match every wallet on the board.
  if (q.startsWith("0x") && q.length >= 4 && e.root.toLowerCase().startsWith(q)) return 3;
  return null;
}

/**
 * The entries that match, best match first (exact name, then names that start
 * with it, then names that contain it, then addresses), and within each group
 * in board order, so ranks still read top to bottom.
 */
export function searchBoard<T extends { root: string; username: string | null }>(entries: T[], q: string): T[] {
  if (!q) return entries;
  const hits: { e: T; quality: number; at: number }[] = [];
  entries.forEach((e, at) => {
    const quality = matchQuality(e, q);
    if (quality !== null) hits.push({ e, quality, at });
  });
  hits.sort((a, b) => a.quality - b.quality || a.at - b.at);
  return hits.map((h) => h.e);
}
