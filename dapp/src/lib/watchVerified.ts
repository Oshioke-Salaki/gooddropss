// Waits for a wallet's verification to go through, so nobody has to tell us
// they've done their face scan. Asks every few seconds while the page is on
// screen, and straight away when they come back to it (the scan may have happened
// in another tab or app). One small read each time; nothing while hidden.

export const WATCH_EVERY_MS = 5_000;

type Page = Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;

/** Calls `onVerified` once, when `check` first says yes. Returns a stop function. */
export function watchVerified(check: () => Promise<boolean>, onVerified: () => void, page: Page = document): () => void {
  let stopped = false;
  let asking = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    page.removeEventListener("visibilitychange", ask);
  };
  const ask = async () => {
    if (stopped || asking || page.visibilityState === "hidden") return;
    asking = true;
    try {
      if ((await check()) && !stopped) { stop(); onVerified(); }
    } catch { /* a network blip: the next ask covers it */ } finally {
      asking = false;
    }
  };
  const timer = setInterval(ask, WATCH_EVERY_MS);
  page.addEventListener("visibilitychange", ask);
  return stop;
}
