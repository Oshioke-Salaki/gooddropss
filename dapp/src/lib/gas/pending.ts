// The one action per wallet we've asked our gas server to run and don't yet know
// the end of. Kept in the browser so a closed tab or a dropped connection can't
// lead to the same G$ being sent twice.

import type { Hex } from "viem";
import type { WireOp } from "./op";

export type Pending = {
  id: Hex;
  op: WireOp;
  auth?: unknown;
  /** First block it could be in. */
  fromBlock: string;
  at: number;
};

/**
 * Long after this we stop holding the wallet up, whatever we can or can't find
 * out. Until then an unfinished action is always settled first, however old: the
 * server closes one off after 5 minutes, but only once it gets the chance to.
 */
export const PENDING_MS = 24 * 60 * 60_000;

const key = (sender: string) => `gd:gas-pending:${sender.toLowerCase()}`;
const memory = new Map<string, string>(); // when the browser blocks storage

export function loadPending(sender: string): Pending | null {
  let raw = memory.get(key(sender)) ?? null;
  try { raw = localStorage.getItem(key(sender)) ?? raw; } catch { /* storage blocked */ }
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Pending;
    if (p && typeof p.id === "string" && p.op && typeof p.at === "number") return p;
  } catch { /* unreadable */ }
  clearPending(sender);
  return null;
}
export function savePending(sender: string, p: Pending) {
  memory.set(key(sender), JSON.stringify(p));
  try { localStorage.setItem(key(sender), JSON.stringify(p)); } catch { /* storage blocked */ }
}
export function clearPending(sender: string) {
  memory.delete(key(sender));
  try { localStorage.removeItem(key(sender)); } catch { /* storage blocked */ }
}
