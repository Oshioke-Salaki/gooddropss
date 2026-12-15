// The badge wall's search, filters and order. Pure, so the wall stays fast with
// a thousand badges and the rules are tested.

export const TIER_RANK = { common: 1, rare: 2, epic: 3, legendary: 4, mythic: 5, limited: 6 } as const;
export type WallTier = keyof typeof TIER_RANK;

export const TIER_LABEL: Record<WallTier, string> = {
  common: "Common", rare: "Rare", epic: "Epic", legendary: "Legendary", mythic: "Mythic", limited: "Limited",
};

export const CATEGORY_LABEL: Record<string, string> = {
  hunting: "Hunting", hiding: "Hiding", streaks: "Streaks", explorer: "Explorer",
  events: "Events", shops: "Shops", community: "Community", limited: "Limited",
};
export const CATEGORY_ORDER = ["hunting", "hiding", "streaks", "explorer", "events", "shops", "community", "limited"];

export type WallStatus = "all" | "earned" | "close" | "locked";
export type WallSort = "earned" | "rarest" | "az";

export interface WallItem {
  id: string;
  name: string;
  description: string;
  earned: boolean;
  earnedAt: number | null;
  holders: number;
  tier?: string;
  category?: string;
  progress?: { have: number; need: number } | null;
}

export interface WallQuery {
  q: string;
  category: string; // "all" or a category
  status: WallStatus;
  sort: WallSort;
}

export const DEFAULT_QUERY: WallQuery = { q: "", category: "all", status: "all", sort: "earned" };

const rank = (t?: string) => TIER_RANK[(t ?? "common") as WallTier] ?? 1;
const ratio = (b: WallItem) => (b.progress && b.progress.need > 0 ? b.progress.have / b.progress.need : 0);
/** Lowercase without accents, so "favourite" finds "Favourite" and "cafe" finds "café". */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Started but not finished: the "Almost there" filter. */
export const isClose = (b: WallItem) => !b.earned && !!b.progress && b.progress.have > 0 && b.progress.have < b.progress.need;

export function filterBadges<T extends WallItem>(badges: T[], query: WallQuery): T[] {
  const words = fold(query.q.trim()).split(/\s+/).filter(Boolean);
  const out = badges.filter((b) => {
    if (query.category !== "all" && (b.category ?? "events") !== query.category) return false;
    if (query.status === "earned" && !b.earned) return false;
    if (query.status === "locked" && b.earned) return false;
    if (query.status === "close" && !isClose(b)) return false;
    if (words.length) {
      const text = fold(`${b.name} ${b.description} ${TIER_LABEL[(b.tier ?? "common") as WallTier] ?? ""} ${CATEGORY_LABEL[b.category ?? ""] ?? ""}`);
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });

  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  if (query.sort === "az") return out.sort(byName);
  if (query.sort === "rarest") {
    // Rarest first: highest tier, then fewest holders.
    return out.sort((a, b) => rank(b.tier) - rank(a.tier) || a.holders - b.holders || byName(a, b));
  }
  // Earned first (newest first), then the ones you're closest to, then by tier.
  return out.sort((a, b) => {
    if (a.earned !== b.earned) return a.earned ? -1 : 1;
    if (a.earned) return (b.earnedAt ?? 0) - (a.earnedAt ?? 0) || rank(b.tier) - rank(a.tier);
    if (query.status === "close" || isClose(a) || isClose(b)) {
      const d = ratio(b) - ratio(a);
      if (d) return d;
    }
    return rank(a.tier) - rank(b.tier);
  });
}

/** Earned and total per category (and "all"), for the filter chips. Only categories that have badges. */
export function categoryCounts(badges: WallItem[]): { id: string; earned: number; total: number }[] {
  const by = new Map<string, { earned: number; total: number }>();
  for (const b of badges) {
    const c = b.category ?? "events";
    const cur = by.get(c) ?? { earned: 0, total: 0 };
    cur.total++;
    if (b.earned) cur.earned++;
    by.set(c, cur);
  }
  const all = { id: "all", earned: badges.filter((b) => b.earned).length, total: badges.length };
  return [all, ...CATEGORY_ORDER.filter((c) => by.has(c)).map((c) => ({ id: c, ...by.get(c)! }))];
}
