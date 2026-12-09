"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { placesToFix, SNOOZE_MS } from "@/lib/placeFix";
import type { Landmark } from "@/types";

const SNOOZE_KEY = (addr: string) => `gd:placesfix:snooze:${addr.toLowerCase()}`;
const DONE_KEY = "gd:placesfix:done";
// The public places list is cached for about a minute, so a place fixed a moment
// ago can come back once more. Remember fixes long enough to hide that, no longer:
// an admin may ask about the same place again later.
const DONE_TTL_MS = 60 * 60 * 1000;

function readDone(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}") as Record<string, number>;
    const now = Date.now();
    return new Set(Object.entries(raw).filter(([, t]) => now - t < DONE_TTL_MS).map(([id]) => id));
  } catch { return new Set(); }
}

function writeDone(id: string) {
  try {
    const raw = JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}") as Record<string, number>;
    const now = Date.now();
    const kept = Object.fromEntries(Object.entries(raw).filter(([, t]) => now - t < DONE_TTL_MS));
    localStorage.setItem(DONE_KEY, JSON.stringify({ ...kept, [id]: now }));
  } catch { /* private mode: the in-memory set still covers this visit */ }
}

/**
 * The places this player added that were asked for a clearer name, and whether
 * to bring it up now. "Later" keeps the card away for a few days.
 */
export function usePlacesToFix(address: string | undefined, landmarks: Landmark[]) {
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [snoozedUntil, setSnoozedUntil] = useState<number | null>(null);

  useEffect(() => { setDone(readDone()); }, []);
  useEffect(() => {
    if (!address) { setSnoozedUntil(null); return; }
    try { setSnoozedUntil(Number(localStorage.getItem(SNOOZE_KEY(address))) || 0); }
    catch { setSnoozedUntil(0); }
  }, [address]);

  const places = useMemo(() => placesToFix(landmarks, address, done), [landmarks, address, done]);

  const snooze = useCallback(() => {
    if (!address) return;
    const until = Date.now() + SNOOZE_MS;
    try { localStorage.setItem(SNOOZE_KEY(address), String(until)); } catch { /* this visit only */ }
    setSnoozedUntil(until);
  }, [address]);

  const markDone = useCallback((id: string) => {
    writeDone(id);
    setDone((s) => new Set(s).add(id));
  }, []);

  // null until storage has been read, so the card never flashes on load.
  const snoozed = snoozedUntil === null || snoozedUntil > Date.now();
  return { places, snoozed, snooze, markDone };
}
