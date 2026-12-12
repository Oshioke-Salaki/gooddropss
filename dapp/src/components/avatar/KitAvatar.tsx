"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m, useReducedMotion } from "framer-motion";
import { kitColor, kitLayers, type KitLook } from "@/lib/avatarKit";

/** Resolve once every image is decoded (or failed): never paint half a look. */
export function decodeAll(srcs: string[]): Promise<void> {
  return Promise.all(srcs.map((src) => {
    const img = new Image();
    img.src = src;
    return img.decode().catch(() => undefined);
  })).then(() => undefined);
}

/**
 * The look to paint: follows `look`, but only once all of its images are
 * decoded, so a change lands in one frame instead of popping in piece by piece.
 */
function useReadyLook(look: KitLook, px: number, enabled: boolean): KitLook {
  const [ready, setReady] = useState(look);
  const want = useRef(look);
  useEffect(() => {
    if (!enabled) return;
    want.current = look;
    let live = true;
    decodeAll(kitLayers(look, px)).then(() => { if (live && want.current === look) setReady(look); });
    return () => { live = false; };
  }, [look, px, enabled]);
  return ready;
}

/**
 * A built avatar: the background colour, then each layer stacked on top.
 * `live` is for the studio: changes wait for their images, and the piece that
 * changed fades and settles into place. Lists use the plain version.
 *
 * `isolate` keeps the layers' stacking order inside the avatar, so anything
 * drawn over it (a rank badge, a verified tick) stays on top.
 */
export function KitAvatar({
  look, size, live = false, shape = "circle", className = "", style,
}: {
  look: KitLook;
  /** CSS pixels, used to pick the image size. Layout comes from className/style. */
  size: number;
  live?: boolean;
  shape?: "circle" | "none";
  className?: string;
  style?: React.CSSProperties;
}) {
  const shown = useReadyLook(look, size, live);
  const paint = live ? shown : look;
  const reduce = useReducedMotion();
  const layers = kitLayers(paint, size);
  const round = shape === "circle" ? "rounded-full" : "";

  return (
    <div
      className={`relative isolate overflow-hidden ${round} ${live ? "motion-safe:transition-colors motion-safe:duration-300" : ""} ${className}`}
      style={{ background: kitColor(paint), ...style }}
    >
      {live ? (
        <AnimatePresence initial={false}>
          {layers.map((src, i) => (
            <m.img
              key={src}
              src={src}
              alt=""
              draggable={false}
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.04, y: -3 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.16 } }}
              transition={{ type: "spring", stiffness: 520, damping: 34, opacity: { duration: 0.14 } }}
              className="absolute inset-0 w-full h-full select-none pointer-events-none"
              style={{ zIndex: i }}
            />
          ))}
        </AnimatePresence>
      ) : (
        layers.map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={src}
            src={src}
            alt=""
            draggable={false}
            decoding="async"
            className="absolute inset-0 w-full h-full select-none pointer-events-none"
            style={{ zIndex: i }}
          />
        ))
      )}
    </div>
  );
}
