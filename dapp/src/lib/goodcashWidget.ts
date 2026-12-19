// Browser only. Loads GoodCash's panel script (pay.goodcash.xyz/widget.js) once
// per page and opens the Add money panel inside a box we own.
//
// The panel is GoodCash's own page in a frame: the bank transfer and the payer's
// ID details are typed there and never reach us. We pass the signed-in wallet,
// so the G$ goes straight to it with nothing to connect or sign.

import type { TopUpAsset, WidgetEvent } from "@/lib/topup";

export const WIDGET_SRC = "https://pay.goodcash.xyz/widget.js";
/** The first version whose top-ups need only the wallet (18 Dec 2026). */
export const MIN_WIDGET_VERSION = "0.4.0";

interface GoodCashGlobal {
  version?: string;
  open(o: Record<string, unknown>): { close(): void };
}

declare global {
  interface Window { GoodCash?: GoodCashGlobal }
}

/** "0.4.0" >= "0.3.9". Missing or odd versions count as too old. */
export function versionAtLeast(have: string | undefined, want: string): boolean {
  if (!have || !/^\d+(\.\d+)*$/.test(have)) return false;
  const a = have.split(".").map(Number);
  const b = want.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

let loading: Promise<GoodCashGlobal> | null = null;

/** The GoodCash global, loading the script the first time. Rejects if it can't load (offline, blocked). */
export function loadWidget(timeoutMs = 15_000): Promise<GoodCashGlobal> {
  if (typeof window === "undefined") return Promise.reject(new Error("browser only"));
  if (window.GoodCash?.open) return Promise.resolve(window.GoodCash);
  loading ??= new Promise<GoodCashGlobal>((resolve, reject) => {
    const done = (err?: Error) => {
      clearTimeout(timer);
      if (err || !window.GoodCash?.open) { loading = null; reject(err ?? new Error("GoodCash didn't load")); return; }
      resolve(window.GoodCash);
    };
    const timer = setTimeout(() => done(new Error("GoodCash took too long to load")), timeoutMs);
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${WIDGET_SRC}"]`);
    const el = existing ?? document.createElement("script");
    el.addEventListener("load", () => done(), { once: true });
    el.addEventListener("error", () => { el.remove(); done(new Error("GoodCash couldn't load")); }, { once: true });
    if (!existing) { el.src = WIDGET_SRC; el.async = true; document.head.appendChild(el); }
  });
  return loading;
}

export interface OpenTopUp {
  publishableKey: string;
  wallet: string;
  amountNaira: number;
  asset: TopUpAsset;
  partnerRef: string;
  container: HTMLElement;
  accent?: string;
  onEvent: (e: WidgetEvent) => void;
}

/** Opens the Add money panel inside `container`. Returns a closer. */
export async function openTopUp(o: OpenTopUp): Promise<{ close(): void }> {
  const gc = await loadWidget();
  if (!versionAtLeast(gc.version, MIN_WIDGET_VERSION)) throw new Error("GoodCash's panel is out of date. Refresh the page and try again.");
  return gc.open({
    publishableKey: o.publishableKey,
    flow: "topup",
    mode: "embed",
    container: o.container,
    wallet: o.wallet,
    amountNaira: o.amountNaira,
    asset: o.asset,
    partnerRef: o.partnerRef,
    theme: { accent: o.accent ?? "#2727E2", mode: "light" },
    onEvent: o.onEvent,
  });
}
