"use client";
// Is our own gas server on for this wallet? The server decides (off, testers, a
// share, everyone; see lib/gasServer/config). Any doubt means no, and the app
// uses Alchemy exactly as before.

const cache = new Map<string, { at: number; on: Promise<boolean> }>();
let pausedUntil = 0;

/** After a problem on our side, use the other way for a while instead of slowing every tap. */
export const pauseOwnGas = (ms: number) => { pausedUntil = Date.now() + ms; };
export const forgetOwnGas = (address: string) => { cache.set(address.toLowerCase(), { at: Date.now(), on: Promise.resolve(false) }); };

export async function ownGasOn(address: string): Promise<boolean> {
  if (Date.now() < pausedUntil) return false;
  const k = address.toLowerCase();
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.on;
  const on = (async () => {
    try {
      const r = await fetch(`/api/gas/send?address=${k}`, { cache: "no-store", signal: AbortSignal.timeout(4_000) });
      return r.ok && ((await r.json()) as { on?: unknown }).on === true;
    } catch { return false; }
  })();
  cache.set(k, { at: Date.now(), on });
  return on;
}

export const __test = { reset() { cache.clear(); pausedUntil = 0; } };
