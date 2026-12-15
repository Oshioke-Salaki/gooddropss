"use client";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import { badgeArtOrTier } from "./badgeArt";
import type { WallBadge } from "./useHunterProfile";
import {
  CATEGORY_LABEL, DEFAULT_QUERY, TIER_LABEL, categoryCounts, filterBadges,
  type WallQuery, type WallSort, type WallStatus, type WallTier,
} from "@/lib/badgeWall";

/** Text colour per tier, matching the medallion rims. */
export const TIER_TEXT: Record<WallTier, string> = {
  common: "text-[#2B7F89]", rare: "text-[#2C2CD0]", epic: "text-[#6A40AE]",
  legendary: "text-[#A9770F]", mythic: "text-[#B8245A]", limited: "text-heading",
};
export const tierText = (t?: string) => TIER_TEXT[(t ?? "common") as WallTier] ?? TIER_TEXT.common;
export const tierLabel = (t?: string) => TIER_LABEL[(t ?? "common") as WallTier] ?? TIER_LABEL.common;

/** One badge face: its own artwork, or its tier's medallion. Never an emoji. */
export function BadgeFace({ badge, size = "grid" }: { badge: WallBadge; size?: "grid" | "large" }) {
  const box = size === "large" ? "w-[280px] h-[280px] max-w-full" : "w-full aspect-square";
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={badgeArtOrTier(badge.id, badge.tier)}
      alt=""
      loading={size === "large" ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      className={`${box} object-contain ${badge.earned ? "" : "grayscale opacity-40"}`}
    />
  );
}

/** "#3 of 5", "2 of 5 left", "All 5 taken". Null for badges without a cap. */
export function limitedLine(b: WallBadge): string | null {
  if (!b.cap) return null;
  if (b.earned && b.serial) return `#${b.serial} of ${b.cap}`;
  if (b.left === 0) return `All ${b.cap} taken`;
  return `${b.left ?? b.cap} of ${b.cap} left`;
}

const STATUSES: { id: WallStatus; label: string }[] = [
  { id: "all", label: "All" }, { id: "earned", label: "Earned" }, { id: "close", label: "Almost there" }, { id: "locked", label: "Locked" },
];
const SORTS: { id: WallSort; label: string }[] = [
  { id: "earned", label: "Earned first" }, { id: "rarest", label: "Rarest first" }, { id: "az", label: "A to Z" },
];
/** Tiles drawn at first; more on request, so a wall of a thousand stays light. */
const PAGE = 60;

interface Props {
  badges: WallBadge[] | null;
  selectedId: string | null;
  onSelect: (badge: WallBadge) => void;
}

/**
 * The badge wall: search, a filter per category (with earned counts), a status
 * filter and an order. Locked badges stay visible (greyed), because the path to
 * the next badge is the point of the wall. Every tile opens the viewer.
 */
export function BadgeGrid({ badges, selectedId, onSelect }: Props) {
  const [query, setQuery] = useState<WallQuery>(DEFAULT_QUERY);
  const [shown, setShown] = useState(PAGE);
  const q = useDeferredValue(query);

  const counts = useMemo(() => (badges ? categoryCounts(badges) : []), [badges]);
  const list = useMemo(() => (badges ? filterBadges(badges, q) : []), [badges, q]);
  useEffect(() => setShown(PAGE), [q]);

  if (badges === null) {
    return (
      <div className="grid grid-cols-3 lg:grid-cols-5 gap-x-2 gap-y-4">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="p-3 flex flex-col items-center gap-2">
            <Skeleton className="w-full aspect-square" />
            <Skeleton className="h-[14px] w-16" />
          </div>
        ))}
      </div>
    );
  }

  if (badges.length === 0) {
    return <p className="text-sm/[140%] text-nav-muted">No badges yet. Claim a drop to start.</p>;
  }

  const set = (patch: Partial<WallQuery>) => setQuery((cur) => ({ ...cur, ...patch }));
  const filtered = q.q.trim() !== "" || q.category !== "all" || q.status !== "all";
  const all = counts[0];

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex items-center justify-between gap-3 text-sm/none">
        <span className="text-nav-muted tabular-nums">
          <span className="text-heading">{all.earned}</span> of {all.total} earned
        </span>
      <label className="flex items-center gap-2 text-sm/none text-nav-muted">
          <span className="sr-only">Order</span>
          <select
            value={query.sort}
            onChange={(e) => set({ sort: e.target.value as WallSort })}
            className="h-9 rounded-full bg-surface px-3 text-sm/none text-heading cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
      </div>

      {/* Search */}
      <label className="relative block">
        <span className="sr-only">Search badges</span>
        <Search className="w-4 h-4 text-nav-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
        <input
          type="search"
          value={query.q}
          onChange={(e) => set({ q: e.target.value })}
          placeholder="Search badges"
          enterKeyHint="search"
          autoComplete="off"
          className="w-full h-11 rounded-full bg-surface pl-10 pr-10 text-base/none text-heading placeholder:text-nav-muted
            outline-none focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-search-cancel-button]:hidden"
        />
        {query.q && (
          <button
            type="button"
            onClick={() => set({ q: "" })}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full grid place-items-center text-nav-muted
              cursor-pointer hover:bg-nav-controls hover:text-heading"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </label>

      {/* Categories, with earned counts */}
      <div className="-mx-1 px-1 flex gap-2 overflow-x-auto no-scrollbar" role="group" aria-label="Badge category">
        {counts.map((c) => {
          const on = query.category === c.id;
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={on}
              onClick={() => set({ category: c.id })}
              className={`shrink-0 h-9 rounded-full px-3.5 text-sm/none flex items-center gap-1.5 cursor-pointer whitespace-nowrap
                motion-safe:transition-colors ${on ? "bg-brand text-white" : "bg-surface text-heading hover:bg-nav-controls"}`}
            >
              {c.id === "all" ? "All" : CATEGORY_LABEL[c.id] ?? c.id}
              <span className={`tabular-nums ${on ? "text-white/75" : "text-nav-muted"}`}>{c.earned}/{c.total}</span>
            </button>
          );
        })}
      </div>

      {/* Status and order */}
      <div className="flex">
        <div className="flex gap-1 rounded-full bg-surface p-1 overflow-x-auto no-scrollbar max-w-full" role="group" aria-label="Show">
          {STATUSES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={query.status === s.id}
              onClick={() => set({ status: s.id })}
              className={`shrink-0 h-8 rounded-full px-3 text-sm/none cursor-pointer whitespace-nowrap motion-safe:transition-colors
                ${query.status === s.id ? "bg-white text-heading shadow-[0px_1px_4px_0px_#0000000F]" : "text-nav-muted hover:text-heading"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 ? (
        <div className="rounded-2xl bg-surface px-4 py-6 text-center">
          <p className="text-sm/[140%] text-nav-muted">
            {query.status === "close" && !q.q ? "Nothing started here yet. Every find moves a badge along." : "No badges match."}
          </p>
          {filtered && (
            <button type="button" onClick={() => setQuery({ ...DEFAULT_QUERY, sort: query.sort })} className="mt-3 text-sm/none text-brand underline cursor-pointer">
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 lg:grid-cols-5 gap-x-2 gap-y-2">
            {list.slice(0, shown).map((badge) => {
              const limit = limitedLine(badge);
              return (
                <button
                  key={badge.id}
                  type="button"
                  onClick={() => onSelect(badge)}
                  aria-pressed={selectedId === badge.id}
                  aria-label={`${badge.name}, ${tierLabel(badge.tier)}, ${badge.earned ? "earned" : "locked"}`}
                  className={`p-2.5 sm:p-3 rounded-2xl flex flex-col items-center text-center gap-1.5 cursor-pointer min-w-0
                    motion-safe:transition-colors ${selectedId === badge.id ? "bg-surface" : "hover:bg-surface/60"}`}
                >
                  <BadgeFace badge={badge} />
                  <span className={`text-sm/[120%] break-words max-w-full ${badge.earned ? "text-heading" : "text-nav-muted"}`}>
                    {badge.name}
                  </span>
                  <span className={`text-xs/none ${tierText(badge.tier)} ${badge.earned ? "" : "opacity-70"}`}>
                    {limit ?? tierLabel(badge.tier)}
                  </span>
                </button>
              );
            })}
          </div>
          {list.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + PAGE * 2)}
              className="self-center h-10 rounded-full bg-surface px-5 text-sm/none text-heading cursor-pointer hover:bg-nav-controls"
            >
              Show more ({(list.length - shown).toLocaleString("en-US")})
            </button>
          )}
        </>
      )}
    </div>
  );
}
