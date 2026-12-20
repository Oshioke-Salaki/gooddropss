// Points race prizes: what a winner is told the next time they open the app.
// The pay script stores one record per winner per race once the payment
// confirms (keys.compPrize); the app shows each prize once per phone.

export interface CompPrize {
  /** The race's board id, e.g. "points-2026-12-12". */
  race: string;
  /** "Points race 1" */
  label: string;
  rank: number;
  g: number;
  /** Unix seconds. */
  paidAt: number;
  txHash: string;
}

/** A stored record, or null when it's missing or malformed. */
export function parseCompPrize(v: unknown): CompPrize | null {
  const r = (typeof v === "string" ? safeJson(v) : v) as Partial<CompPrize> | null;
  if (!r || typeof r !== "object") return null;
  if (typeof r.race !== "string" || !r.race) return null;
  if (!Number.isInteger(r.rank) || r.rank! < 1) return null;
  if (typeof r.g !== "number" || !(r.g > 0)) return null;
  return {
    race: r.race, label: typeof r.label === "string" && r.label ? r.label : "Points race",
    rank: r.rank!, g: Math.floor(r.g),
    paidAt: typeof r.paidAt === "number" ? r.paidAt : 0, txHash: typeof r.txHash === "string" ? r.txHash : "",
  };
}

/** The newest prize this phone hasn't shown yet; null when there's nothing new. */
export function prizeToShow(prizes: CompPrize[], seen: string[]): CompPrize | null {
  return [...prizes].filter((p) => !seen.includes(p.race)).sort((a, b) => b.paidAt - a.paidAt)[0] ?? null;
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st. */
export function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

function safeJson(v: string): unknown { try { return JSON.parse(v); } catch { return null; } }
