// What the portal and the admin page show about an always-on campaign.
// Client-safe: types and words only.

import type { AonCampaign } from "@/lib/alwaysOn/config";
import type { LogEntry } from "@/lib/alwaysOn/store";

export interface AonView {
  campaign: AonCampaign;
  /** Whole G$. spent = found by hunters; live = on the map now; held = waiting in the seeding wallet; left = budget not yet committed. */
  money: { spentG: number; liveG: number; heldG: number; refundedG: number; leftG: number };
  liveDrops: number;
  placedTodayG: number;
  /** The last run's decision for this campaign, if any. */
  plan: { code: string; at: number; placed?: number } | null;
  log?: LogEntry[];
}

/** One line under the campaign name. */
export function statusLine(v: Pick<AonView, "campaign" | "plan">): { text: string; tone: "good" | "wait" | "act" | "off" } {
  const c = v.campaign;
  if (c.status === "pending") return { text: "Waiting for review", tone: "wait" };
  if (c.status === "rejected") return { text: "Needs a change", tone: "act" };
  if (c.status === "ended") return { text: "Ended", tone: "off" };
  if (c.status === "paused") return { text: c.pausedBy === "admin" ? "Paused by GoodDrops" : "Paused", tone: "off" };
  const code = v.plan?.code;
  switch (code) {
    case "seed": return { text: "Placing drops", tone: "good" };
    case "on-pace": return { text: "On schedule", tone: "good" };
    case "off-day": return { text: "No drops today", tone: "good" };
    case "outside-hours": return { text: "Outside drop hours", tone: "good" };
    case "map-full": return { text: "Most drops at once are out", tone: "good" };
    case "budget-used": return { text: "Budget used up. Add more to keep going", tone: "act" };
    case "no-funds": return { text: "Add G$ or raise your spending limit", tone: "act" };
    case "no-spots": return { text: "Not enough known spots in your areas", tone: "act" };
    default: return { text: "Starting soon", tone: "wait" };
  }
}

export const LOG_TEXT: Record<LogEntry["kind"], string> = {
  pull: "G$ moved in for today's drops",
  create: "Drops placed",
  claimed: "Found by hunters",
  reclaim: "Unfound drops taken back",
  refund: "Refunded to you",
  adopted: "Drops placed",
  note: "Update",
};
