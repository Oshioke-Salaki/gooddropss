// Money in & out as the second admin sees it: every player, and every total,
// without the owner's own money (the owner has one wallet, OWNER_ADDRESS). SERVER ONLY. The owner's rows are taken out
// here, before anything is sent, so they never reach the other admin's browser.

import { isOwnerAddress } from "@/lib/admins";
import type { Totals } from "@/lib/goodcashServer";
import type { TopUpTotals } from "@/lib/topupServer";

/**
 * Withdrawals without the owner's. Pass totals read with the FULL log: the sums
 * are added up from the rows that are left, never the grand total minus something.
 */
export function cashOutsWithout(t: Totals, recentN: number): Totals {
  const rows = t.recent.filter((r) => !isOwnerAddress(r.wallet) && !isOwnerAddress(r.root));
  return {
    count: rows.length,
    g: rows.reduce((s, r) => s + (Number(r.amountG) || 0), 0),
    naira: rows.reduce((s, r) => s + (r.naira || 0), 0),
    people: new Set(rows.map((r) => (r.root || r.wallet).toLowerCase())).size,
    recent: rows.slice(0, recentN),
  };
}

/** Money added with naira, without the owner's. Same rule: pass the full log. */
export function topUpsWithout(t: TopUpTotals, recentN: number): TopUpTotals {
  const rows = t.recent.filter((r) => !isOwnerAddress(r.wallet));
  return {
    count: rows.length,
    naira: rows.reduce((s, r) => s + (r.amountNaira || 0), 0),
    people: new Set(rows.map((r) => r.wallet.toLowerCase())).size,
    recent: rows.slice(0, recentN),
  };
}
