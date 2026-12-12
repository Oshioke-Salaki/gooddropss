"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Map, Trophy, History, RotateCw, WifiOff } from "lucide-react";
import {
  COMP_DEFAULT, REF_COMP_DEFAULT, compPhase, inRefCompWindow,
  type CompConfig, type RefCompConfig,
} from "@/lib/competition";
import { INVITE_BONUS_DEFAULT, inInviteBonusWindow, type InviteBonusConfig } from "@/lib/inviteBonus";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import { SEASON_ENDS, SEASON_FINAL_PAYDAY } from "@/lib/seasonLineup";

export interface SeasonStatus {
  /** True while any competition is inside its window. */
  live: boolean;
  /** A season opens within the next two weeks: show the run-up, not "off-season". */
  upcoming: boolean;
  /** Something has run before — there are standings worth looking back at. */
  hasPast: boolean;
  points: CompConfig;
  refs: RefCompConfig;
  bonus: InviteBonusConfig;
  /**
   * Which referral competition the Referrals tab shows: the sponsored invite
   * bonus or the classic pay-per-referral one, whichever started most recently.
   */
  referral: "bonus" | "classic";
}

/** How far ahead a scheduled season replaces the off-season card with its run-up. */
const RUN_UP_SECS = 14 * 86400;

const getJson = <T,>(url: string): Promise<T | null> =>
  fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : null)).catch(() => null);

/** One quiet retry for a flaky connection, only when the first try failed. */
async function getWithRetry<T>(url: string): Promise<T | null> {
  const first = await getJson<T>(url);
  if (first) return first;
  await new Promise((r) => setTimeout(r, 1500));
  return getJson<T>(url);
}

/**
 * Is a season running right now?
 *
 * Reads the live configs (the admin can move dates from the dashboard). If they
 * can't be read even after a retry, this says so ("error") rather than guessing
 * from compiled dates, which could tell players nothing is running mid-season.
 * `null` while loading.
 */
export function useSeasonStatus(): { status: SeasonStatus | null | "error"; retry: () => void } {
  const [status, setStatus] = useState<SeasonStatus | null | "error">(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [points, refs, bonus] = await Promise.all([
        getWithRetry<CompConfig>("/api/comp/config"),
        getWithRetry<RefCompConfig>("/api/comp/referrals/config"),
        getWithRetry<InviteBonusConfig>("/api/comp/invite-bonus/config"),
      ]);
      if (cancelled) return;
      if (!points || !refs || !bonus) { setStatus("error"); return; }
      const p = { ...COMP_DEFAULT, ...points };
      const r = { ...REF_COMP_DEFAULT, ...refs };
      const b = { ...INVITE_BONUS_DEFAULT, ...bonus };
      const referral = b.startsAt >= r.startsAt ? "bonus" : "classic";
      const now = Math.floor(Date.now() / 1000);
      const live = compPhase(p, now) === "live" || inRefCompWindow(r, now) || inInviteBonusWindow(b, now);
      const refStart = referral === "bonus" ? b.startsAt : r.startsAt;
      const nextStart = Math.min(...[p.startsAt, refStart].filter((t) => t > now), Infinity);
      setStatus({
        live,
        upcoming: !live && nextStart - now <= RUN_UP_SECS,
        hasPast: now >= p.endsAt || now >= r.endsAt,
        points: p,
        refs: r,
        bonus: b,
        referral,
      });
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  const retry = useCallback(() => { setStatus(null); setAttempt((n) => n + 1); }, []);
  return { status, retry };
}

/** The competitions couldn't be loaded: say so, and offer to try again. */
export function SeasonLoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="mx-auto w-full max-w-[560px] bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 lg:p-8 flex flex-col items-center text-center">
      <span className="w-16 h-16 rounded-full bg-surface text-heading flex items-center justify-center">
        <WifiOff className="w-7 h-7" strokeWidth={1.75} />
      </span>
      <h2 className="text-xl/none text-heading mt-5">We couldn&apos;t load the competitions</h2>
      <p className="text-sm/[150%] text-nav-muted mt-3 max-w-[420px]">
        Your connection may have dropped. Your points and referrals are safe; this only affects what this page can show right now.
      </p>
      <button type="button" onClick={onRetry}
        className="mt-6 h-12 px-6 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2 cursor-pointer motion-safe:transition-colors hover:bg-brand/90">
        <RotateCw className="w-[18px] h-[18px]" strokeWidth={1.75} /> Try again
      </button>
    </div>
  );
}

/**
 * The between-seasons state. The boards and all their logic stay in the tree
 * (PointsBoard / ReferralBoard) and come back the moment a window opens — this
 * is what people see in the meantime, instead of a finished leaderboard.
 */
const PRIMARY = "h-12 px-6 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2 cursor-pointer motion-safe:transition-colors hover:bg-brand/90";
const SECONDARY = "h-12 px-6 rounded-full border border-line bg-white text-base/none text-heading flex items-center justify-center gap-2 cursor-pointer motion-safe:transition-colors hover:bg-surface";

export function OffSeasonCard({ hasPast, onShowPast, now }: { hasPast: boolean; onShowPast: () => void; now: number }) {
  // For a month after the December season, say it finished and when the last prizes go out.
  const justEnded = now > SEASON_ENDS && now < SEASON_ENDS + 30 * 86400;
  const standings = hasPast && (
    <button type="button" onClick={onShowPast} className={justEnded ? PRIMARY : SECONDARY}>
      <History className="w-[18px] h-[18px]" strokeWidth={1.75} />
      {justEnded ? "See the final standings" : "Last season\u2019s standings"}
    </button>
  );
  const map = (
    <Link href="/" className={justEnded && hasPast ? SECONDARY : PRIMARY}>
      <Map className="w-[18px] h-[18px]" strokeWidth={1.75} />
      Back to the map
    </Link>
  );
  return (
    <div className="mx-auto w-full max-w-[560px] bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 lg:p-8 flex flex-col items-center text-center">
      <span className="w-16 h-16 rounded-full bg-brand-soft text-brand flex items-center justify-center">
        <Trophy className="w-7 h-7" strokeWidth={1.75} />
      </span>
      <h2 className="text-xl/none text-heading mt-5">{justEnded ? "This season has finished" : "No competition running right now"}</h2>
      <p className="text-sm/[150%] text-nav-muted mt-3 max-w-[420px]">
        {justEnded
          ? `Thank you for playing. The last prizes are paid on ${SEASON_FINAL_PAYDAY}, straight to winners' GoodDrops wallets. The next season is announced here and on X.`
          : "Seasons are short, real-money sprints with a G$ prize pool for the top droppers, hunters and recruiters. The next one is announced here and on X. Until then, every drop and find still counts toward your streak, badges and the rankings."}
      </p>
      <div className="flex flex-col sm:flex-row gap-3 mt-6 w-full sm:w-auto">
        {justEnded ? <>{standings}{map}</> : <>{map}{standings}</>}
      </div>
    </div>
  );
}

export function OffSeasonSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[560px] bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 lg:p-8 flex flex-col items-center">
      <Skeleton className="w-16 h-16" />
      <Skeleton className="h-5 w-64 mt-5" />
      <Skeleton className="h-4 w-80 mt-4" />
      <Skeleton className="h-4 w-72 mt-2" />
      <Skeleton className="h-12 w-44 mt-6" />
    </div>
  );
}
