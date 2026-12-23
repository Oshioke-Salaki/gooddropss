import { track as vercelTrack } from "@vercel/analytics";

// The funnel we care about: opened -> signed in -> verified -> first claim ->
// first drop -> invited. Event names are fixed here so a typo can't silently
// create a new, never-graphed series in the dashboard.
/** Where a claim was started: the drop sheet, the drop page, hunt mode, or a shop's sheet/receipt. */
export type ClaimSurface = "sheet" | "page" | "hunt" | "shop" | "cashback";

type Events = {
  sign_in_opened: Record<string, never>;
  sign_in_completed: { method: "email" | "google" | "wallet" | "partner" };
  /** "Connect with Valora" tapped inside Valora's browser. */
  valora_connect_started: Record<string, never>;
  /** It didn't finish: WalletConnect couldn't start, Valora never opened, the person declined, or another error. */
  valora_connect_failed: { reason: "walletconnect_start" | "timeout" | "declined" | "error" };
  verify_started: Record<string, never>;
  verify_completed: Record<string, never>;
  onboarding_avatar_saved: Record<string, never>;
  onboarding_name_saved: Record<string, never>;
  claim_started: { surface: ClaimSurface };
  claim_succeeded: { rarity: string; surface: ClaimSurface };
  claim_failed: { reason: ClaimFailReason; surface: ClaimSurface };
  hunt_started: Record<string, never>;
  drop_created: { kind: "single" | "multi" | "chain"; count?: number };
  first_drop_nudge: { action: "shown" | "start" | "later" };
  first_drop_bonus: { status: string };
  welcome_tapped: { action: "signup" | "verify" | "hide" | "hunt" | "pass_on" };
  welcome_opened: { amountG: number };
  shop_payment_succeeded: { amountG: number };
  /** "Spend it nearby" after a claim: how many shops it listed (0 = the empty row). */
  spend_nearby_shown: { shops: number; surface: ClaimSurface };
  /** A shop tapped from that panel: its place in the list and whether Pay was open. */
  spend_nearby_tapped: { rank: number; payHere: boolean; surface: ClaimSurface };
  aon_action: { action: "create" | "update" | "pause" | "resume" | "withdraw" | "share" | "unshare"; ok: boolean };
  aon_report_opened: { surface: "portal" | "shared" | "admin" };
  aon_report_link_copied: Record<string, never>;
  aon_approved: { amountG: number };
  // Shop cashback (lib/cashback)
  cashback_action: { action: "save" | "pause" | "resume" | "end"; ok: boolean };
  cashback_approved: { amountG: number };
  cashback_earned_shown: { amountG: number };
  invite_link_copied: Record<string, never>;
  invite_qr_opened: Record<string, never>;
  event_submitted: { category: string };
  event_reminder_on: Record<string, never>;
  event_shared: Record<string, never>;
  event_calendar_added: Record<string, never>;
  event_door_opened: Record<string, never>;
  event_leftovers_reclaimed: Record<string, never>;
  event_screen_opened: Record<string, never>;
  tx_sponsored: { fn: string };
  flow_vote_prompt_shown: Record<string, never>;
  wrapped_prompt_shown: Record<string, never>;
  wrapped_opened: { from: "prompt" | "wallet" | "profile" | "menu" };
  streak_reward_shown: { week: number; g: number };
  streak_reward_opened: { week?: number };
  comp_prize_shown: { race: string; rank: number; g: number };
  flow_vote_cast: { points: number };
  flow_vote_blocked: { reason: "identity_elsewhere" | "refused" | "no_points" };
  tx_sponsor_fallback: { fn: string };
  cashout_opened: Record<string, never>;
  cashout_unit: { unit: "g" | "usd" };
  topup_sheet_opened: Record<string, never>;
  shop_pay_unit: { unit: "g" | "ngn" };
  topup_unit: { unit: "ngn" | "usd" };
  topup_opened: { amount: number; asset: string };
  topup_created: { amount: number; asset: string };
  topup_delivered: Record<string, never>;
  topup_back: Record<string, never>;
  cashout_started: { amountG: number };
  cashout_sent: { amountG: number };
  cashout_paid: { amountG: number };
  cashout_failed: { reason: string };
  cashout_again: { action: "shown" | "later" | "sent" | "paid" | "returned" };
  reclaim_prompt: { action: "shown" | "done" | "later" | "failed"; drops: number };
  avatar_kit: { action: "saved" | "shared" | "picture"; via?: "sheet" | "x" };
  avatar_intro: { action: "shown" | "build" | "later" };
  placesfix_shown: { count: number };
  placesfix_opened: { count: number };
  placesfix_done: { renamed: number; removed: number; skipped: number };
  season_feedback_sent: { kind: string };
  season_content_sent: { category: string };
};

export type ClaimFailReason =
  | "rejected" | "too_far" | "not_verified" | "already_claimed" | "expired" | "gas" | "network" | "pending" | "other";

/** Sort a raw claim error into a handful of buckets — never send the message itself. */
export function claimFailReason(e: unknown): ClaimFailReason {
  const m = String((e as { shortMessage?: string; message?: string })?.shortMessage
    ?? (e as { message?: string })?.message ?? e ?? "").toLowerCase();
  if (/reject|denied|cancel/.test(m)) return "rejected";
  if (/too far|distance|range|proof|location/.test(m)) return "too_far";
  if (/whitelist|verif|identity/.test(m)) return "not_verified";
  if (/already|claimed|gone/.test(m)) return "already_claimed";
  if (/expir/.test(m)) return "expired";
  if (/gas|fund|insufficient/.test(m)) return "gas";
  if (/network|fetch|timeout|rpc/.test(m)) return "network";
  return "other";
}

/**
 * Fire a funnel event. Never throws and is a no-op on the server, so a call
 * can sit right next to money code without ever being able to break it. Props
 * are coarse by design: no addresses, emails or exact amounts.
 */
export function track<E extends keyof Events>(event: E, ...props: Events[E] extends Record<string, never> ? [] : [Events[E]]) {
  if (typeof window === "undefined") return;
  try {
    vercelTrack(event, (props[0] ?? undefined) as Record<string, string | number | boolean | null> | undefined);
  } catch { /* analytics must never affect the app */ }
}
