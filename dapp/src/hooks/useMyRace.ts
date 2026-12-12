"use client";
import { useCallback, useEffect, useState } from "react";

export type Race = { phase: "upcoming" | "live" | "ended"; rank: number | null; score: number };

/**
 * Your standing in the current race: the leaderboard's compact answer (a few
 * hundred bytes, CDN-cached). null while loading, "error" if it failed.
 */
export function useMyRace(address: string | undefined) {
  const [race, setRace] = useState<Race | null | "error">(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!address) return;
    let live = true;
    setRace(null);
    fetch(`/api/comp/leaderboard?address=${address.toLowerCase()}&me=1`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (live) setRace({ phase: d.phase ?? "upcoming", rank: d.rank ?? null, score: Number(d.score ?? 0) }); })
      .catch(() => { if (live) setRace("error"); });
    return () => { live = false; };
  }, [address, attempt]);
  return { race, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
