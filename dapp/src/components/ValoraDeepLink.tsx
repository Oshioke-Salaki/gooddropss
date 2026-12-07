"use client";
import { useEffect, useSyncExternalStore } from "react";
import { wagmiConfig } from "@/lib/wagmi";
import { isValoraBrowser, valoraPairingLink } from "@/lib/valora";

// Inside Valora's in-app browser, WalletConnect's own wallet list is suppressed
// (wagmi `showQrModal: false`). Here we catch the pairing URI the connector emits
// and open it in Valora straight away, so "Connect with Valora" goes to Valora's
// approve screen instead of a 30-wallet chooser. Inert everywhere else.
//
// The latest link is also kept for the sign-in sheet (useValoraPairingLink), so it
// can offer an "Open Valora" button the person taps themselves: a link opened by a
// tap always works, even where an automatic jump is held back.

type Message = { type?: string; data?: unknown };
type Emitter = { on: (e: string, cb: (p: Message) => void) => void; off: (e: string, cb: (p: Message) => void) => void };

let latest: string | null = null;
const listeners = new Set<() => void>();
function publish(link: string | null) {
  latest = link;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** The Valora link for the pairing in progress, or null. */
export function useValoraPairingLink(): string | null {
  return useSyncExternalStore(subscribe, () => latest, () => null);
}

/** Forget the current pairing link (a new attempt is starting, or it's done). */
export function clearValoraPairingLink() {
  publish(null);
}

export function ValoraDeepLink() {
  useEffect(() => {
    if (!isValoraBrowser()) return;
    const wc = wagmiConfig.connectors.find((c) => c.id === "walletConnect");
    if (!wc) return;

    const onMessage = (payload: Message) => {
      if (payload?.type === "display_uri" && typeof payload.data === "string") {
        const link = valoraPairingLink(payload.data);
        publish(link);
        window.location.href = link;
      }
    };
    // The walletConnect connector emits { type: "display_uri", data: uri } on its
    // emitter's "message" event.
    const emitter = (wc as unknown as { emitter: Emitter }).emitter;
    emitter.on("message", onMessage);
    return () => emitter.off("message", onMessage);
  }, []);
  return null;
}
