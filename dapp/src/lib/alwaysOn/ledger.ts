// The money of one always-on campaign, in wei, as running totals.
//
// Every G$ movement the seeding wallet makes for a campaign is one of:
//   pulled     sponsor wallet -> seeding wallet (transferFrom, within the approval)
//   created    seeding wallet -> drops (locked in the GoodDrops contract)
//   claimed    a drop found by a hunter (the only real spend)
//   reclaimed  an expired drop taken back -> seeding wallet
//   refunded   seeding wallet -> sponsor wallet
//
// From those, the facts every screen and decision uses:
//   held      = pulled + reclaimed - created - refunded   (in the seeding wallet, this campaign's)
//   live      = created - claimed - reclaimed              (locked in drops on the map)
//   committed = claimed + live                             (counts against the budget)
//
// Pure. The engine applies one entry per confirmed transaction (see engine).

export interface Totals {
  pulled: bigint;
  created: bigint;
  claimed: bigint;
  reclaimed: bigint;
  refunded: bigint;
}

export type EntryKind = keyof Totals;

export const ZERO: Totals = { pulled: 0n, created: 0n, claimed: 0n, reclaimed: 0n, refunded: 0n };

export const WEI = 10n ** 18n;
export const toWei = (g: number): bigint => BigInt(Math.round(g)) * WEI;
/** Whole G$, rounded down. */
export const toG = (wei: bigint): number => Number(wei / WEI);

export function held(t: Totals): bigint { return t.pulled + t.reclaimed - t.created - t.refunded; }
export function live(t: Totals): bigint { return t.created - t.claimed - t.reclaimed; }
export function committed(t: Totals): bigint { return t.claimed + live(t); }

/** Add one movement. Throws if it would break an invariant, so a bad entry is never stored. */
export function apply(t: Totals, kind: EntryKind, wei: bigint): Totals {
  if (wei <= 0n) throw new Error(`ledger: ${kind} must be positive`);
  const next = { ...t, [kind]: t[kind] + wei };
  check(next);
  return next;
}

/** The invariants. A violation means a bug or a missed transaction: stop, don't guess. */
export function check(t: Totals): void {
  for (const k of Object.keys(ZERO) as EntryKind[]) if (t[k] < 0n) throw new Error(`ledger: negative ${k}`);
  if (held(t) < 0n) throw new Error("ledger: more left the seeding wallet than came in");
  if (live(t) < 0n) throw new Error("ledger: more came back from drops than went into them");
}

/** Stored as decimal strings: JSON has no bigint. */
export type TotalsJson = Record<EntryKind, string>;

export function toJson(t: Totals): TotalsJson {
  return { pulled: String(t.pulled), created: String(t.created), claimed: String(t.claimed), reclaimed: String(t.reclaimed), refunded: String(t.refunded) };
}

export function fromJson(j: Partial<Record<EntryKind, unknown>> | null | undefined): Totals {
  const big = (v: unknown): bigint => {
    if (typeof v === "string" && /^\d+$/.test(v)) return BigInt(v);
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) return BigInt(v);
    return 0n;
  };
  const t: Totals = {
    pulled: big(j?.pulled), created: big(j?.created), claimed: big(j?.claimed),
    reclaimed: big(j?.reclaimed), refunded: big(j?.refunded),
  };
  check(t);
  return t;
}

/** What the sponsor sees, in whole G$. */
export function summary(t: Totals, totalBudgetG: number) {
  const c = committed(t);
  return {
    spentG: toG(t.claimed),
    liveG: toG(live(t)),
    heldG: toG(held(t)),
    refundedG: toG(t.refunded),
    leftG: Math.max(0, totalBudgetG - toG(c)),
  };
}
