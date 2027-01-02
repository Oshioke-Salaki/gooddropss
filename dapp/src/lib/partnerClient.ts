// Tells the server about people coming through a partner app, for /admin/partners,
// and handles a partner's own link (gooddrops.xyz/?via=goodbuild).
import { lastLogin, partnerById, rememberLogin } from "@/lib/partner";
import { oncePerDay, oncePerVisit, sendBeacon } from "@/lib/visitBeacon";
import type { PartnerStep, PartnerVia } from "@/lib/partnerStats";

const URL_PARAM = "via";
const FROM_KEY = "gd:partner:from";
const send = (body: object) => sendBeacon("/api/partner/seen", body);

export const countPartnerStep = (partner: string, step: PartnerStep) => send({ partner, step });

export const reportPartnerWallet = (partner: string, via: PartnerVia, address: string) =>
  oncePerDay(`gd:partner:seen:${partner}:${via}:${address.toLowerCase()}`, () => send({ partner, via, address }));

/**
 * Arrived through a partner's link: remember it for this visit, and open sign-in
 * on that partner's step for someone who has never signed in on this device.
 */
export function notePartnerLink(search: string): void {
  const p = partnerById(new URLSearchParams(search).get(URL_PARAM));
  if (!p) return;
  try { sessionStorage.setItem(FROM_KEY, p.id); } catch { /* private mode */ }
  if (!lastLogin()) rememberLogin(`partner:${p.id}`);
  oncePerVisit(`gd:partner:visit:${p.id}`, () => countPartnerStep(p.id, "visit"));
}

/** The partner whose link opened this visit, if any. */
export function partnerLinkVisit(): string | null {
  try { return partnerById(sessionStorage.getItem(FROM_KEY))?.id ?? null; } catch { return null; }
}

export const partnerLink = (id: string) => `https://www.gooddrops.xyz/?${URL_PARAM}=${id}`;
