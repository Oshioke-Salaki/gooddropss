"use client";
import { kitColor, kitLayers, type KitLook } from "@/lib/avatarKit";
import { prefersNativeShare } from "@/lib/share";

// Sharing a hunter. Two images:
//   card     the hunter card the server draws (app/hunter/[address]/
//            opengraph-image): avatar, "Hey, I'm …", their numbers. The same
//            image X shows for a hunter link, so a post looks the same either way.
//   picture  just the avatar, 1024px square, drawn here: a profile photo.
// Phones hand the card to the share sheet (pick X, or anywhere); computers
// open a ready X post whose link unfurls into the card.

const SITE = "https://gooddrops.xyz";

export function hunterUrl(address: string): string {
  return `${SITE}/hunter/${address.toLowerCase()}`;
}

/**
 * The hunter card as a PNG. `fresh` (anything that changes with the card, e.g.
 * the look's id) skips a cached copy from before a change.
 */
export async function fetchCard(address: string, fresh = ""): Promise<Blob | null> {
  try {
    const res = await fetch(`/hunter/${address.toLowerCase()}/opengraph-image${fresh ? `?v=${encodeURIComponent(fresh)}` : ""}`);
    return res.ok ? await res.blob() : null;
  } catch { return null; }
}

function canShareFile(file: File): boolean {
  try { return prefersNativeShare() && !!navigator.canShare?.({ files: [file] }); } catch { return false; }
}

/**
 * Post on X. The share sheet only opens straight after a tap, so callers fetch
 * the card ahead of time and pass it in. The link carries `fresh` so X fetches
 * a new preview after a change instead of an old cached one.
 */
export async function shareOnX(
  { text, address, card, fresh = "" }: { text: string; address: string; card?: Blob | null; fresh?: string },
): Promise<"shared" | "opened" | "cancelled"> {
  const url = hunterUrl(address);
  if (card) {
    const file = new File([card], "gooddrops-hunter.png", { type: "image/png" });
    if (canShareFile(file)) {
      try {
        await navigator.share({ files: [file], text: `${text}\n\n${url}` });
        return "shared";
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return "cancelled";
        // Some browsers refuse files at the last step: fall through to X.
      }
    }
  }
  const link = fresh ? `${url}?v=${encodeURIComponent(fresh)}` : url;
  window.open(
    `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`,
    "_blank", "noopener,noreferrer",
  );
  return "opened";
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** The avatar alone, 1024px square, for a profile photo. */
export async function renderPicture(look: KitLook): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 1024;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = kitColor(look);
  ctx.fillRect(0, 0, 1024, 1024);
  for (const img of await Promise.all(kitLayers(look, 1024).map(load))) ctx.drawImage(img, 0, 0, 1024, 1024);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("no image"))), "image/png"));
}

/** Save the picture: the share sheet on a phone (Save Image), a download elsewhere. */
export async function savePicture(look: KitLook, picture?: Blob | null): Promise<void> {
  const blob = picture ?? await renderPicture(look);
  const file = new File([blob], "gooddrops-avatar.png", { type: "image/png" });
  if (canShareFile(file)) {
    try { await navigator.share({ files: [file] }); return; } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "gooddrops-avatar.png";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Phones save through the share sheet; computers download. */
export const savesViaSheet = (): boolean => prefersNativeShare();
