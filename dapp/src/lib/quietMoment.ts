// Prompts that open on their own (take back G$, the avatar invite…) wait for a
// quiet moment, so they never land on top of sign-up, a find, or each other.

/** Is any modal open right now (sheets, the avatar studio, other prompts)? */
export const anyDialogOpen = (): boolean =>
  typeof document !== "undefined" && !!document.querySelector('[role="dialog"][aria-modal="true"]');

/**
 * Call `go` once nothing has been open for 1.5 seconds, starting no sooner than
 * `afterMs` from now (stagger prompts by giving them different delays).
 * Returns a cancel function.
 */
export function waitForQuiet(afterMs: number, go: () => void): () => void {
  const startAt = Date.now() + afterMs;
  let quiet = 0;
  const timer = setInterval(() => {
    if (Date.now() < startAt) return;
    quiet = anyDialogOpen() ? 0 : quiet + 1;
    if (quiet >= 3) { clearInterval(timer); go(); }
  }, 500);
  return () => clearInterval(timer);
}
