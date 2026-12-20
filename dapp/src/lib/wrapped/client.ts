// Fetching a Wrapped in the browser. One request per person per page visit:
// the popup, the wallet row and the profile card start it as soon as someone
// shows they're about to open it, and the player picks up the same answer.
import type { WrappedStats } from "@/lib/wrapped/stats";
import type { WrappedWords } from "@/lib/wrapped/copy";

export type WrappedResult =
  | { kind: "ready"; stats: WrappedStats; words: WrappedWords }
  | { kind: "empty" }
  | { kind: "error" };

const pending = new Map<string, Promise<WrappedResult>>();

export function fetchWrapped(address: string): Promise<WrappedResult> {
  const a = address.toLowerCase();
  let p = pending.get(a);
  if (!p) {
    p = fetch(`/api/wrapped?address=${a}`)
      .then(async (r): Promise<WrappedResult> => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !j) return { kind: "error" };
        if (j.empty) return { kind: "empty" };
        return { kind: "ready", stats: j.stats, words: j.words };
      })
      .catch((): WrappedResult => ({ kind: "error" }));
    pending.set(a, p);
    // A failure isn't kept: the next try asks again.
    p.then((r) => { if (r.kind === "error") pending.delete(a); });
  }
  return p;
}

/** Start loading without waiting: for buttons that lead to a Wrapped. */
export function prefetchWrapped(address: string | undefined | null): void {
  if (address) void fetchWrapped(address);
}
