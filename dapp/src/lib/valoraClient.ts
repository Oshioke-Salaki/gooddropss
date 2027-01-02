// Tells the server about Valora visits, for /admin/valora. Never throws, never
// waits: it sits next to sign-in code and must not be able to slow or break it.
import { oncePerVisit, sendBeacon } from "@/lib/visitBeacon";
import type { ValoraStep, ValoraVia } from "@/lib/valoraStats";

const send = (body: object) => sendBeacon("/api/valora/seen", body);

export const countValoraStep = (step: ValoraStep) => send({ step });
export const countValoraOpen = () => oncePerVisit("gd:valora:opened", () => countValoraStep("opened"));
export const reportValoraWallet = (address: string, via: ValoraVia) =>
  oncePerVisit(`gd:valora:seen:${via}:${address.toLowerCase()}`, () => send({ address, via }));
