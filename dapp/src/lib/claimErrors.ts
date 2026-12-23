// Turns the raw, scary errors that wallets / RPCs / the GoodDollar SDK throw into
// short, honest, actionable messages. Never dump a raw "-32603 Load failed" or
// "insufficient funds for gas * price + value: have 111…" at a hunter again.

import { PAUSED_SEND_MESSAGE } from "@/lib/paused";

/** Shown when a player has used today's free transactions and has too little CELO. */
export const DAILY_LIMIT_MESSAGE =
  "You've used today's free actions. More unlock tomorrow, or ask for a small top-up in the GoodDrops Telegram community to keep going now.";

/** Couldn't pay the fee: short on CELO, or today's free transactions are used up. */
export const isFeeShortfall = (kind: ClaimErrorKind) => kind === "gas" || kind === "dailyLimit";

export type ClaimErrorKind =
  | "rejected"   // user dismissed the wallet prompt (show nothing)
  | "claimed"    // someone else already claimed it (terminal)
  | "expired"    // the drop expired (terminal)
  | "self"       // can't claim your own drop (terminal)
  | "paused"     // an admin paused this player (terminal)
  | "gas"        // not enough CELO for the network fee / faucet couldn't top up
  | "dailyLimit" // used today's free (sponsored) transactions and short on CELO
  | "network"    // RPC/timeout/rate-limit — transient
  | "verify"     // GoodDollar verification needed
  | "location"   // not close enough
  | "event"      // an event drop that hasn't unlocked yet (terminal for now)
  | "answer"     // riddle answer missing or wrong (fix the answer, then retry)
  | "task"       // merchant task drop not unlocked yet
  | "unknown";

export interface FriendlyError {
  message:  string;   // "" means show nothing (user simply cancelled)
  terminal: boolean;  // true → retrying can't succeed (offer "back to map", not "try again")
  kind:     ClaimErrorKind;
}

// Pull a searchable string out of whatever was thrown (Error, viem error with
// shortMessage/details/cause, plain object, string).
export function extractErrorText(raw: unknown): string {
  if (raw == null) return "";
  if (typeof raw === "string") return raw;
  const e = raw as Record<string, unknown>;
  const parts = [
    e.shortMessage, e.details, e.message, e.reason,
    (e.cause as Record<string, unknown> | undefined)?.shortMessage,
    (e.cause as Record<string, unknown> | undefined)?.message,
    (e.cause as Record<string, unknown> | undefined)?.details,
  ].filter((p): p is string => typeof p === "string");
  return parts.join(" · ");
}

/**
 * An email wallet's send whose end we don't know (lib/gas/ownGas, lib/sponsor): "this" one may
 * still run, or an "earlier" one is in the way and this one was never sent.
 */
export function unfinishedSend(e: unknown): "this" | "earlier" | null {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return /this is taking longer than usual|sent but hasn't confirmed yet/i.test(m) ? "this" : /your last action (is still going|went) through/i.test(m) ? "earlier" : null;
}

export function friendlyClaimError(raw: unknown): FriendlyError {
  const text = extractErrorText(raw);
  const m = text.toLowerCase();

  // User simply dismissed the wallet prompt — not an error worth showing.
  if (/user rejected|user denied|rejected the request|denied transaction|action_rejected|request rejected|user cancell?ed|cancell?ed by user/.test(m))
    return { message: "", terminal: false, kind: "rejected" };

  // It may still go through (lib/gas/ownGas, lib/sponsor). Never say "try again"
  // here: that's how the same G$ gets sent twice.
  const going = /(this is taking longer than usual\. check your activity before trying again\.|your last action is still going through\. give it a few seconds, then try again\.|your last action went through after all\. check your activity before trying again\.)/i.exec(text);
  if (going) return { message: going[1], terminal: false, kind: "network" };
  if (/sent but hasn't confirmed yet/.test(m))
    return { message: "This is taking longer than usual. Check your activity before trying again.", terminal: false, kind: "network" };

  // An event drop before its event starts (from /api/claim-proof). The server's
  // sentence names the event, so show it as-is.
  const eventLock = /(this drop unlocks when .+? starts\.|.+? was (?:cancelled|taken down), so its drops stay locked\.|the hunt at .+? has ended\.|you've reached the limit of \d+ drops? per person at .+?\. leave the rest for others\.)/i.exec(text);
  if (eventLock) return { message: eventLock[1], terminal: true, kind: "event" };

  // The server's own claim sentences (see /api/claim-proof). Matched before the
  // fuzzy rules below so, e.g., a wrong riddle answer never reads as a generic
  // failure and our own outage never reads as "get closer".
  if (/not quite|that's not the answer|wrong answer/.test(m) && !/too many/.test(m))
    return { message: "Not quite. That's not the answer. Have another go.", terminal: false, kind: "answer" };
  if (/answer the riddle/.test(m))
    return { message: "Answer the riddle to claim this drop.", terminal: false, kind: "answer" };
  if (/too many wrong answers/.test(m))
    return { message: "Too many wrong answers. Wait a minute, then try again.", terminal: false, kind: "answer" };
  if (/riddle is missing/.test(m))
    return { message: "This drop's riddle is missing, so it can't be claimed.", terminal: true, kind: "expired" };
  if (/do the task|merchant scan/.test(m))
    return { message: "Do the task first, then ask the shop to scan your code to unlock this drop.", terminal: false, kind: "task" };
  if (/private drop token/.test(m))
    return { message: "This is a private drop. Open it from the link you were sent to claim it.", terminal: true, kind: "expired" };
  if (/paused, so it can't send/.test(m))
    return { message: PAUSED_SEND_MESSAGE, terminal: true, kind: "paused" };
  if (/paused from claiming/.test(m))
    return { message: "This account has been paused from claiming drops. If you think this is a mistake, message the GoodDrops team.", terminal: true, kind: "paused" };
  if (/impossible travel/.test(m))
    return { message: "Your location jumped too far, too fast. Wait a moment where you are, then try again.", terminal: false, kind: "location" };
  if (/another country/.test(m))
    return { message: "Your internet connection is coming from another country. Turn off any VPN and try again.", terminal: false, kind: "location" };
  if (/spoof/.test(m))
    return { message: "We couldn't confirm your location. Move a little closer and try again.", terminal: false, kind: "location" };
  if (/temporarily unavailable|not configured|storage unavailable|internal error|couldn't check this drop's event/.test(m))
    return { message: "Something's not working on our side. Give it a minute and try again.", terminal: false, kind: "network" };

  // The contract's own revert reason is the most reliable signal there is, so
  // read it first. viem's message also carries the call's signature and args
  // ("…uint256 deadline…", hex addresses), which the fuzzy rules below would
  // otherwise latch onto — e.g. every revert used to read as "took too long".
  const named = /error: (\w+)\(\)/.exec(m)?.[1];
  if (named) {
    const byName: Record<string, FriendlyError> = {
      alreadyclaimed:  { message: "Someone beat you to it — this drop has already been claimed.", terminal: true, kind: "claimed" },
      dropinactive:    { message: "Someone beat you to it — this drop has already been claimed.", terminal: true, kind: "claimed" },
      dropexpired:     { message: "This drop has expired and can no longer be claimed.", terminal: true, kind: "expired" },
      selfclaim:       { message: "You can't claim your own drop.", terminal: true, kind: "self" },
      notwhitelisted:  { message: "You need to verify with GoodDollar before you can claim.", terminal: false, kind: "verify" },
      proofexpired:    { message: "That took a little too long — tap Try again for a fresh attempt.", terminal: false, kind: "network" },
      proofalreadyused:{ message: "That took a little too long — tap Try again for a fresh attempt.", terminal: false, kind: "network" },
      dropnotfound:    { message: "This drop doesn't exist anymore.", terminal: true, kind: "expired" },
    };
    if (byName[named]) return byName[named];
  }

  // Already claimed / no longer active — retrying can't win.
  if (/already claimed|alreadyclaimed|already been claimed|dropinactive|no longer active|not active anymore|solved (this|the) riddle first|someone else|reserved|being claimed/.test(m))
    return { message: "Someone beat you to it — this drop has already been claimed.", terminal: true, kind: "claimed" };

  // Expired (but not a *proof* expiry, which is transient — handled below).
  if (/dropexpired|drop has expired|drop expired/.test(m))
    return { message: "This drop has expired and can no longer be claimed.", terminal: true, kind: "expired" };

  if (/selfclaim|claim your own|own drop/.test(m))
    return { message: "You can't claim your own drop.", terminal: true, kind: "self" };

  // Today's free transactions are used up (see ensureGasAfterSponsor). Checked
  // before "gas": it's the same shortfall, with a kinder and truer reason.
  if (/daily free transactions used/.test(m))
    return { message: DAILY_LIMIT_MESSAGE, terminal: false, kind: "dailyLimit" };

  // Gas / faucet — the big one behind the reported errors. Not enough CELO for the
  // network fee, or GoodDollar's gas faucet couldn't top the wallet up.
  if (/insufficient funds|insufficient balance|gas \* price|gas required exceeds|balance threshold|after faucet|faucet|out of gas|not enough celo|funds for gas/.test(m))
    return { message: "Your wallet needs a small top-up to do this. Ask in the GoodDrops Telegram community and we'll help, then tap Try again.", terminal: false, kind: "gas" };

  // Server proof expired / already used → just retry to mint a fresh one.
  if (/proofexpired|proof expired|proofalreadyused|proof (has )?(already )?(been )?(used|expired)|deadline (passed|exceeded|expired)|signature expired/.test(m))
    return { message: "That took a little too long — tap Try again for a fresh attempt.", terminal: false, kind: "network" };

  // RPC / network / rate-limit — transient. Covers "Magic RPC Error [-32603] Load failed".
  if (/load failed|network error|networkerror|timeout|timed out|failed to fetch|-32603|-32000|rpc|connection|econn|econnreset|\b50[234]\b|bad gateway|service unavailable|rate limit|too many requests|nonce|replacement transaction/.test(m))
    return { message: "Network hiccup — check your connection and tap Try again.", terminal: false, kind: "network" };

  if (/not whitelisted|notwhitelisted|not verified|identity|whitelist/.test(m))
    return { message: "You need to verify with GoodDollar before you can claim.", terminal: false, kind: "verify" };

  if (/too far|out of range|not close enough|proximity|location|gps/.test(m))
    return { message: "You're not close enough to this drop — get nearer and try again.", terminal: false, kind: "location" };

  // Anything else: stay human, never leak the raw string.
  return { message: "That didn't go through. Please try again.", terminal: false, kind: "unknown" };
}

// Same idea for the daily UBI claim (GoodDollar Citizen SDK), which mostly fails
// on the gas faucet. Reuses the claim mapper; only the fallback copy differs.
export function friendlyUbiError(raw: unknown): string {
  const fe = friendlyClaimError(raw);
  if (fe.kind === "rejected") return "";
  if (fe.kind === "gas")
    return "Your wallet needs a small top-up to collect your UBI. Ask in the GoodDrops Telegram community and we'll help, then try again.";
  if (fe.kind === "unknown") return "Couldn't claim your UBI right now — please try again.";
  return fe.message;
}

/** Heading for an event notice, from the server's sentence (see friendlyClaimError). */
export function eventLockTitle(message: string, startLabel: string | null): string {
  const m = message.toLowerCase();
  if (m.includes("per person")) return "You've hit this event's limit";
  if (m.includes("has ended")) return "This hunt is over";
  if (m.includes("was cancelled")) return "Event cancelled";
  if (m.includes("taken down")) return "Event taken down";
  return startLabel ? `Unlocks ${startLabel}` : "Not unlocked yet";
}
