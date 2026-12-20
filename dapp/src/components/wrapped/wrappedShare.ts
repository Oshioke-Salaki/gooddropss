"use client";
// Sharing a Wrapped. The server draws two images from the same numbers:
//   story   1080x1920, for saving and for phone share sheets (Instagram, WhatsApp)
//   card    1200x630, the preview X shows for a /wrapped link
// Phones hand the story image to the share sheet; computers open an X post
// whose link unfurls into the card.
import { copyText, prefersNativeShare } from "@/lib/share";
import { wrappedPost } from "@/lib/wrapped/share";

const SITE = "https://gooddrops.xyz";

export function wrappedUrl(address: string): string {
  return `${SITE}/wrapped/${address.toLowerCase()}`;
}

/** One card's link: X shows that card as the preview. No card: the summary. */
export function cardUrl(address: string, card?: string | null): string {
  return card ? `${wrappedUrl(address)}?card=${encodeURIComponent(card)}` : wrappedUrl(address);
}

export function storyImagePath(address: string, card?: string | null): string {
  return `/wrapped/${address.toLowerCase()}/story-image${card ? `?card=${encodeURIComponent(card)}` : ""}`;
}

/** Fetched ahead of the tap, because the share sheet only opens straight after one. */
export async function fetchStoryImage(address: string, card?: string | null): Promise<Blob | null> {
  try {
    const res = await fetch(storyImagePath(address, card));
    return res.ok ? await res.blob() : null;
  } catch { return null; }
}

export async function shareWrapped(
  { text, address, image, card }: { text: string; address: string; image: Blob | null; card?: string | null },
): Promise<"shared" | "opened" | "cancelled"> {
  const url = cardUrl(address, card);
  const post = wrappedPost(text);
  if (image && prefersNativeShare()) {
    const file = new File([image], "gooddrops-wrapped.png", { type: "image/png" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: `${post}\n\n${url}` });
        return "shared";
      }
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "cancelled";
    }
  }
  window.open(
    `https://x.com/intent/post?text=${encodeURIComponent(post)}&url=${encodeURIComponent(url)}`,
    "_blank", "noopener,noreferrer",
  );
  return "opened";
}

/** Downloads the story image. In-app browsers that block downloads get it in a new tab. */
export function saveImage(image: Blob | null, address: string, card?: string | null): void {
  if (!image) { window.open(storyImagePath(address, card), "_blank", "noopener"); return; }
  const href = URL.createObjectURL(image);
  const a = document.createElement("a");
  a.href = href;
  a.download = `gooddrops-wrapped-2026${card ? `-${card}` : ""}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}

export function copyWrappedLink(address: string): Promise<boolean> {
  return copyText(wrappedUrl(address));
}
