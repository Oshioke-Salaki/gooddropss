"use client";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { Nav } from "@/components/Nav";
import { inviteUrl } from "@/lib/referral";
import { useAuth } from "@/hooks/useAuth";
import { Trophy, UserPlus } from "lucide-react";
import { PointsBoard } from "./PointsBoard";
import { ReferralBoard } from "./ReferralBoard";
import { InviteBonusBoard } from "./InviteBonusBoard";
import { PhasePill, type Phase } from "./shared";
import { OffSeasonCard, OffSeasonSkeleton, SeasonLoadFailed, useSeasonStatus } from "./OffSeason";
import { SeasonRunUp } from "./SeasonRunUp";
import { AllCompetitions } from "./AllCompetitions";
import { StreakProgress } from "./StreakProgress";
import { compPhase, inRefCompWindow } from "@/lib/competition";
import { inInviteBonusWindow, inviteBonusG } from "@/lib/inviteBonus";

type Tab = "points" | "referrals";
const TAB_KEY = "gd:comp:tab";

const TABS: { id: Tab; label: string; Icon: typeof Trophy }[] = [
  { id: "points", label: "Points", Icon: Trophy },
  { id: "referrals", label: "Referrals", Icon: UserPlus },
];

// Two competitions run side by side, each with its own pot, rules and leaderboard.
// The Referrals tab shows whichever referral competition is current: the
// sponsored invite bonus, or the classic pay-per-referral one (whose last
// season stays one click away).
// Only the selected board is mounted, so the other one never fetches or renders —
// switching tabs costs one request, not two.
export default function CompetitionPage() {
  const { address } = useAccount();
  const { login } = useAuth();
  const [tab, setTab] = useState<Tab>("points");
  // The mounted board reports its phase up so the header pill can show it.
  const [phase, setPhase] = useState<Phase | null>(null);
  // Words for the pill when the board has something better to say (the break between races).
  const [phaseLabel, setPhaseLabel] = useState<string | null>(null);
  const reportPhase = useCallback((p: Phase, label?: string | null) => { setPhase(p); setPhaseLabel(label ?? null); }, []);
  // Between seasons the boards are hidden behind a short "nothing running"
  // card. The full UI is one click away ("last season's standings") and returns
  // on its own when the next window opens — nothing is removed.
  const { status: seasonStatus, retry: retrySeason } = useSeasonStatus();
  const season = seasonStatus === "error" ? null : seasonStatus;
  const [showPast, setShowPast] = useState(false);
  // The previous classic referral season, opened from the invite-bonus board.
  const [pastRefs, setPastRefs] = useState(false);
  // The page re-renders once, at the start time, so the run-up flips to the live
  // boards without a reload. (The countdown ticks inside the banner, so the
  // boards below never re-render every second.)
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const refCfg = season ? (season.referral === "bonus" ? season.bonus : season.refs) : null;
  const nextStart = season && refCfg ? Math.min(season.points.startsAt, refCfg.startsAt) : 0;
  useEffect(() => {
    const ms = nextStart * 1000 - Date.now();
    if (!nextStart || ms <= 0 || ms > 2 ** 31 - 1) return;
    const t = setTimeout(() => setNow(Math.floor(Date.now() / 1000)), ms + 50);
    return () => clearTimeout(t);
  }, [nextStart]);
  const liveNow = !!season && (compPhase(season.points, now) === "live" || inRefCompWindow(season.refs, now) || inInviteBonusWindow(season.bonus, now));
  const runUp = !!season && season.upcoming && !liveNow && now < nextStart;
  const boardsVisible = liveNow || runUp || showPast;

  // Remember the last tab within the session so a refresh doesn't bounce the user
  // back. Read after mount to keep server and first client render identical.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(TAB_KEY);
      if (saved === "points" || saved === "referrals") setTab(saved);
    } catch { /* storage blocked — default tab is fine */ }
  }, []);
  function pick(next: Tab) {
    // The other board reports its own phase once it loads; don't show this one's meanwhile.
    if (next !== tab) { setPhase(null); setPhaseLabel(null); }
    setTab(next);
    try { sessionStorage.setItem(TAB_KEY, next); } catch { /* ignore */ }
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "https://gooddrops.xyz";
  const myLink = address ? inviteUrl(origin, address) : "";
  const index = TABS.findIndex((t) => t.id === tab);

  return (
    <div className="min-h-screen bg-surface font-sans">
      <Nav />
      <div className="pt-nav">
        <div className="px-4 lg:px-15 pt-10 pb-32">
          {/* Header: title + phase, and the competition switcher */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-6">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 min-w-0">
              <h1 className="text-[32px]/none lg:text-4xl/none text-heading">Competition</h1>
              {boardsVisible
                ? <PhasePill phase={phase ?? "upcoming"} loading={phase === null} label={phaseLabel} />
                : season && (
                  <span className="h-9 px-4 rounded-full bg-white text-sm/none text-nav-muted flex items-center">
                    Off-season
                  </span>
                )}
            </div>
            {/* Same sliding pill as the leaderboard toggle, with these two tabs. */}
            {boardsVisible && (
            <div
              role="tablist"
              aria-label="Competitions"
              className="relative bg-white rounded-full p-1 flex items-center w-full lg:w-fit shrink-0"
            >
              <div
                aria-hidden
                className="absolute top-1 left-1 h-10 w-[calc(50%-4px)] lg:w-35 rounded-full bg-brand
                  motion-safe:transition-transform motion-safe:duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ transform: `translateX(${index * 100}%)` }}
              />
              {TABS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => pick(id)}
                  className={`relative z-10 h-10 flex-1 lg:flex-none lg:w-35 flex items-center justify-center gap-x-3.5 rounded-full text-sm/none cursor-pointer
                    motion-safe:transition-colors ${tab === id ? "text-white" : "text-nav-muted hover:text-heading"}`}
                >
                  <Icon size={18} strokeWidth={1.75} className="shrink-0" />
                  {label}
                </button>
              ))}
            </div>
            )}
          </div>

          {runUp && season && (
            <SeasonRunUp points={season.points} refs={season.refs} bonus={season.referral === "bonus" ? season.bonus : null} onPick={(t) => {
              pick(t);
              document.getElementById("comp-boards")?.scrollIntoView({ behavior: "smooth", block: "start" });
            }} />
          )}

          {/* Static dates, no request: shown straight away, even if the boards can't load. */}
          <AllCompetitions onPick={(t) => {
            if (season && !boardsVisible) setShowPast(true);
            pick(t);
            document.getElementById("comp-boards")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }} />

          {/* Its own request and its own states; hides itself outside the streak weeks. */}
          <StreakProgress address={address} onSignIn={login} />

          <div id="comp-boards" className="scroll-mt-28">
          {seasonStatus === "error" ? (
            <SeasonLoadFailed onRetry={retrySeason} />
          ) : season === null ? (
            <OffSeasonSkeleton />
          ) : !boardsVisible ? (
            <OffSeasonCard hasPast={season.hasPast} onShowPast={() => setShowPast(true)} now={now} />
          ) : tab === "points"
            ? <PointsBoard address={address} myLink={myLink} onSwitch={() => pick("referrals")} onSignIn={login} onPhase={reportPhase} runUp={runUp}
                inviteBonus={season.referral === "bonus" ? { bonusG: inviteBonusG(season.bonus), sponsor: season.bonus.sponsor } : null} />
            : season.referral === "bonus" && !pastRefs
              ? <InviteBonusBoard address={address} myLink={myLink} onSwitch={() => pick("points")} onSignIn={login} onPhase={reportPhase} runUp={runUp}
                  refPoints={season.points.referralBonusWeight ?? null}
                  onShowPast={season.refs.startsAt < season.bonus.startsAt ? () => setPastRefs(true) : undefined} />
              : (
                <>
                  {pastRefs && (
                    <button type="button" onClick={() => setPastRefs(false)}
                      className="mb-4 inline-flex items-center gap-2 text-sm/none text-brand cursor-pointer px-2">
                      Back to the {season.bonus.sponsor} referral competition
                    </button>
                  )}
                  <ReferralBoard address={address} myLink={myLink} onSwitch={() => pick("points")} onSignIn={login} onPhase={reportPhase} runUp={runUp} />
                </>
              )}
          </div>
        </div>
      </div>
    </div>
  );
}
