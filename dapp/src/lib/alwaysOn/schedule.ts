// How much one scheduled run should place for one campaign. Pure.
//
// Drops go out evenly across the sponsor's daily window: by any moment, about
// (time gone / window length) of the daily limit should be out, one run ahead
// so the first run of the day places something. Every run is also held to:
// the batch limit (the contract takes up to 20 drops of one size per call),
// the most drops live at once, the budget left, and the money we can actually
// reach (what we hold for this campaign plus the sponsor's approval and
// balance). The answer names the tightest limit, so the portal can say why.

import type { AonCampaign } from "@/lib/alwaysOn/config";

/** The contract's createManyDrops limit. */
export const BATCH_MAX = 20;
/**
 * Pacing alone never sends fewer drops than this in one transaction (except in
 * the day's last slot): each transaction has a fixed cost, and a one-drop batch
 * costs about 70% more per drop than a full one (measured on the contract).
 * Small daily limits use a smaller floor so the day still gets ~4 batches.
 */
export const MIN_BATCH = 5;
/** Lagos is UTC+1 all year. */
const LAGOS_OFFSET_S = 3600;

export type SkipReason =
  | "not-active"
  | "off-day"
  | "outside-hours"
  | "on-pace"          // today's share is already out
  | "map-full"         // the most drops at once are already live
  | "budget-used"      // the total budget is committed (claimed + live)
  | "no-funds";        // the approval or the sponsor's wallet can't cover a drop

export type Plan =
  | { kind: "seed"; count: number; sizeG: number; pullG: number }
  | { kind: "skip"; reason: SkipReason };

export interface PlanInput {
  cfg: Pick<AonCampaign, "status" | "days" | "startHour" | "endHour" | "minDropG" | "maxDropG" | "dailyCapG" | "maxLive" | "totalBudgetG">;
  nowS: number;
  /** Minutes between runs. */
  runEveryMin: number;
  /** G$ placed today (Lagos day) for this campaign. */
  placedTodayG: number;
  /** Drops of this campaign live now. */
  liveCount: number;
  /** Claimed + live, whole G$. */
  committedG: number;
  /** G$ the seeding wallet holds for this campaign. */
  heldG: number;
  /** What's left of the sponsor's approval to the seeding wallet, and their G$ balance. */
  allowanceG: number;
  sponsorBalanceG: number;
  /** 0 <= r < 1, picks the drop size. */
  rand: number;
}

/** Lagos day number and seconds since its midnight. */
export function lagosClock(nowS: number): { weekday: number; secOfDay: number; dayKey: string } {
  const t = nowS + LAGOS_OFFSET_S;
  const d = new Date(t * 1000);
  return { weekday: d.getUTCDay(), secOfDay: ((t % 86_400) + 86_400) % 86_400, dayKey: d.toISOString().slice(0, 10) };
}

export function planRun(i: PlanInput): Plan {
  const { cfg } = i;
  if (cfg.status !== "active") return { kind: "skip", reason: "not-active" };

  const { weekday, secOfDay } = lagosClock(i.nowS);
  if (!cfg.days.includes(weekday)) return { kind: "skip", reason: "off-day" };
  const start = cfg.startHour * 3600, end = cfg.endHour * 3600;
  if (secOfDay < start || secOfDay >= end) return { kind: "skip", reason: "outside-hours" };

  // Where today should be by the end of this run's slot.
  const share = Math.min(1, (secOfDay - start + i.runEveryMin * 60) / (end - start));
  const dueG = Math.floor(cfg.dailyCapG * share) - i.placedTodayG;
  if (dueG < cfg.minDropG) return { kind: "skip", reason: "on-pace" };

  const room = cfg.maxLive - i.liveCount;
  if (room <= 0) return { kind: "skip", reason: "map-full" };

  const budgetLeftG = cfg.totalBudgetG - i.committedG;
  if (budgetLeftG < cfg.minDropG) return { kind: "skip", reason: "budget-used" };

  const reachG = Math.max(0, i.heldG) + Math.max(0, Math.min(i.allowanceG, i.sponsorBalanceG));
  if (reachG < cfg.minDropG) return { kind: "skip", reason: "no-funds" };

  // A size in the sponsor's range, never more than any limit allows for one drop.
  const span = cfg.maxDropG - cfg.minDropG;
  const r = Math.min(Math.max(i.rand, 0), 0.999999);
  let sizeG = cfg.minDropG + Math.floor(r * (span + 1));
  sizeG = Math.min(sizeG, dueG, budgetLeftG, reachG);
  sizeG = Math.max(sizeG, cfg.minDropG);

  const byDue = Math.floor(dueG / sizeG);
  const hardCap = Math.min(BATCH_MAX, room, Math.floor(budgetLeftG / sizeG), Math.floor(reachG / sizeG));
  const count = Math.min(byDue, hardCap);
  if (count < 1) return { kind: "skip", reason: "on-pace" };
  // Wait for a fuller batch when only the pace is holding it back.
  const perDay = cfg.dailyCapG / ((cfg.minDropG + cfg.maxDropG) / 2);
  const floor = Math.max(1, Math.min(MIN_BATCH, Math.ceil(perDay / 4)));
  const lastSlot = secOfDay + i.runEveryMin * 60 >= end;
  if (count < floor && byDue < hardCap && !lastSlot) return { kind: "skip", reason: "on-pace" };

  const needG = count * sizeG;
  const pullG = Math.max(0, needG - Math.max(0, i.heldG));
  return { kind: "seed", count, sizeG, pullG };
}

/** Words for the portal. */
export const SKIP_TEXT: Record<SkipReason, string> = {
  "not-active": "Not running",
  "off-day": "No drops today",
  "outside-hours": "Outside drop hours",
  "on-pace": "On schedule",
  "map-full": "Most drops at once are live",
  "budget-used": "Budget used up",
  "no-funds": "Add G$ or raise your spending limit",
};
