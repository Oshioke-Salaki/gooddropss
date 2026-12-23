// Paused players (lib/bans) can't move G$ out through the app: no sending, no
// paying, no hiding drops, no withdrawing. Taking back their own expired drops
// still works. The server refuses what it pays for or creates (sponsored
// actions, withdrawals); this check covers wallets that pay their own way.

import type { CallKind } from "@/lib/sponsorPolicy";

export const PAUSED_SEND_MESSAGE =
  "This account has been paused, so it can't send or withdraw G$. If you think this is a mistake, message the GoodDrops team.";

export class PausedError extends Error {
  constructor() { super(PAUSED_SEND_MESSAGE); this.name = "PausedError"; }
}

const OUT = new Set<CallKind | null>(["transfer", "drop", "approve", "cashout", "resend"]);
/** Would any of these take money out of the wallet? */
export const movesG = (kinds: (CallKind | null)[]) => kinds.some((k) => OUT.has(k));

const clear = new Map<string, number>();

/** Throws PausedError for a paused player. If we can't tell, let it through: honest players come first. */
export async function refusePaused(address: string): Promise<void> {
  const k = address.toLowerCase();
  if (Date.now() - (clear.get(k) ?? 0) < 60_000) return;
  let paused = false;
  try {
    const r = await fetch(`/api/paused?address=${k}`, { cache: "no-store", signal: AbortSignal.timeout(3_000) });
    paused = r.ok && ((await r.json()) as { paused?: unknown }).paused === true;
    if (r.ok && !paused) clear.set(k, Date.now());
  } catch { /* can't tell */ }
  if (paused) throw new PausedError();
}

export const __test = { reset() { clear.clear(); } };
