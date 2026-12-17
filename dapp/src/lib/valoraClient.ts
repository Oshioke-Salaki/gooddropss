// Tells the server about Valora visits, for /admin/valora. Never throws, never
// waits: it sits next to sign-in code and must not be able to slow or break it.
import type { ValoraStep, ValoraVia } from "@/lib/valoraStats";

function send(body: object) {
  // Local development shares the live storage, so it never reports.
  if (typeof window === "undefined" || process.env.NODE_ENV !== "production") return;
  try {
    void fetch("/api/valora/seen", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true,
    }).catch(() => {});
  } catch { /* counting must never affect the app */ }
}

/** Run once per key in this tab's visit; storage blocked = run anyway. */
function oncePerVisit(key: string, run: () => void) {
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch { /* private mode */ }
  run();
}

export const countValoraStep = (step: ValoraStep) => send({ step });
export const countValoraOpen = () => oncePerVisit("gd:valora:opened", () => countValoraStep("opened"));
export const reportValoraWallet = (address: string, via: ValoraVia) =>
  oncePerVisit(`gd:valora:seen:${via}:${address.toLowerCase()}`, () => send({ address, via }));
