"use client";
import { useEffect, type RefObject } from "react";

/**
 * A card pinned to the bottom of the map (welcome chest, nothing-nearby, places
 * to rename) publishes its height as --gd-cold-inset, so the map's floating
 * buttons (zoom, locate, Drop) lift above it instead of hiding under it.
 *
 * Only below lg: there the card spans the width and really covers the buttons.
 * At lg and up it's a 440px panel in the middle with the buttons clear on either
 * side. Measured, not hardcoded, because the copy and so the height can change.
 *
 * A hidden card publishes nothing and touches nothing, so it never clears the
 * height of another card that is showing.
 */
export function useMapCardInset(ref: RefObject<HTMLElement | null>, visible: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!visible || !el) return;
    const root = document.documentElement;
    const wide = window.matchMedia("(min-width: 1024px)");
    const publish = () => root.style.setProperty("--gd-cold-inset", wide.matches ? "0px" : `${el.offsetHeight + 12}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    wide.addEventListener("change", publish);
    return () => {
      ro.disconnect();
      wide.removeEventListener("change", publish);
      root.style.setProperty("--gd-cold-inset", "0px");
    };
  }, [ref, visible]);
}
