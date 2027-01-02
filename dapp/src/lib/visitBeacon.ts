// Small "this happened" notes to our own server, for admin pages. Never throws
// and never waits: it sits next to sign-in code and must not slow or break it.

export function sendBeacon(url: string, body: object) {
  // Local development shares the live storage, so it never reports.
  if (typeof window === "undefined" || process.env.NODE_ENV !== "production") return;
  try {
    void fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true,
    }).catch(() => {});
  } catch { /* counting must never affect the app */ }
}

/** Run once per key a day on this device; storage blocked = run anyway. */
export function oncePerDay(key: string, run: () => void) {
  try {
    const today = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem(key) === today) return;
    localStorage.setItem(key, today);
  } catch { /* private mode */ }
  run();
}

/** Run once per key in this tab's visit; storage blocked = run anyway. */
export function oncePerVisit(key: string, run: () => void) {
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch { /* private mode */ }
  run();
}
