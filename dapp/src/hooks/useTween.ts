"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Glides a number from its last value to `target` (ease-out), so a figure
 * that changes reads as one number moving rather than a flicker. Jumps
 * straight there when the person asks for reduced motion.
 */
export function useTween(target: number, durationMs = 450): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  const shown = useRef(target);

  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !Number.isFinite(target)) { shown.current = target; setValue(target); return; }
    from.current = shown.current;
    let raf = 0;
    let start: number | null = null;
    const tick = (ts: number) => {
      start ??= ts;
      const t = Math.min(1, (ts - start) / durationMs);
      const v = from.current + (target - from.current) * (1 - Math.pow(1 - t, 3));
      shown.current = v;
      setValue(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);

  return value;
}
