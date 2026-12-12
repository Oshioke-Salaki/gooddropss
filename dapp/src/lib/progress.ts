// The "Your progress" panel's choices, kept pure so they're tested.

export interface BadgeWithProgress {
  id: string;
  name: string;
  description: string;
  earned: boolean;
  progress?: { have: number; need: number } | null;
}

/**
 * The badge someone is closest to: unearned, with a count, the furthest along
 * (ties go to the one that needs less). null when there's nothing in reach.
 */
export function pickNextBadge<T extends BadgeWithProgress>(badges: T[]): T | null {
  let best: T | null = null, bestRatio = -1;
  for (const b of badges) {
    const p = b.progress;
    if (b.earned || !p || p.need <= 0 || p.have >= p.need) continue;
    const ratio = p.have / p.need;
    if (ratio > bestRatio || (ratio === bestRatio && best?.progress && p.need < best.progress.need)) {
      best = b; bestRatio = ratio;
    }
  }
  return best;
}

/** Streak goals, matching the streak badges (On Fire, Unstoppable, Iron Hunter). */
export const STREAK_GOALS = [7, 14, 30] as const;

/** The next streak goal above `best`, or null once all are done. */
export function nextStreakGoal(best: number): number | null {
  return STREAK_GOALS.find((g) => g > best) ?? null;
}

/** "1,240" for counts, compact above 10k ("12.4k"). */
export function count(n: number): string {
  return n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n.toLocaleString("en-US");
}
