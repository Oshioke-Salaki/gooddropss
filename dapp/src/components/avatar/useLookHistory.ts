"use client";
import { useCallback, useState } from "react";
import type { KitLook } from "@/lib/avatarKit";

const LIMIT = 40;

/**
 * Undo and redo for the studio. `change` records the current look before
 * moving on; a new change after an undo drops the redo trail, as in any editor.
 */
export function useLookHistory(look: KitLook, setLook: (l: KitLook) => void) {
  const [past, setPast] = useState<KitLook[]>([]);
  const [future, setFuture] = useState<KitLook[]>([]);

  const change = useCallback((next: KitLook) => {
    setPast((p) => [...p.slice(-(LIMIT - 1)), look]);
    setFuture([]);
    setLook(next);
  }, [look, setLook]);

  const undo = useCallback(() => {
    if (!past.length) return;
    setFuture((f) => [look, ...f]);
    setLook(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  }, [past, look, setLook]);

  const redo = useCallback(() => {
    if (!future.length) return;
    setPast((p) => [...p, look]);
    setLook(future[0]);
    setFuture((f) => f.slice(1));
  }, [future, look, setLook]);

  return { change, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0 };
}
