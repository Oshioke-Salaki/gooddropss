// Paying a shop with a price in naira. The customer types naira; we send the
// G$ that the shop would turn back into that much naira at today's withdrawal
// rate (after every withdrawal fee), so a ₦50,000 bill really pays ₦50,000.
// Rounded UP to whole G$: the shop is never short.

export type PayUnit = "g" | "ngn";

/** Whole G$ (as a plain string) worth `naira` to the shop, or "" when it can't be worked out. */
export function gForNaira(naira: number, nairaPerG: number | null): string {
  if (!nairaPerG || !(nairaPerG > 0) || !(naira > 0) || !Number.isFinite(naira)) return "";
  return String(Math.ceil(naira / nairaPerG - 1e-9));
}

/** Digits only for a naira amount, no leading zeros, at most ₦100,000,000. */
export function cleanNairaInput(v: string): string {
  return v.replace(/\D/g, "").replace(/^0+/, "").slice(0, 9);
}

/** "50000" → "50,000" for display. */
export const groupNaira = (v: string) => v.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const UNIT_KEY = "gd:shop:unit";

/** The unit this person typed in last time; naira by default for people in Nigeria. */
export function loadPayUnit(inNigeria: boolean): PayUnit {
  try {
    const v = localStorage.getItem(UNIT_KEY);
    if (v === "g" || v === "ngn") return v;
  } catch { /* private mode */ }
  return inNigeria ? "ngn" : "g";
}

export function savePayUnit(u: PayUnit) {
  try { localStorage.setItem(UNIT_KEY, u); } catch { /* private mode */ }
}
