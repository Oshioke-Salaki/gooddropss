"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useProfiles } from "@/hooks/useProfile";
import {
  Trophy, Gift, Star, UserPlus, Coins, MapPin, Target, Network, Store,
} from "lucide-react";
import { ordinal } from "@/app/leaderboard/components/RankBadge";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import {
  fmtG, fmtScore, useNow, usePoll,
  Countdown, HowStep, HowToPlay, StatCard, Chip, InviteLink, SignInCard, CrossLink, useOtherStanding,
  BoardHeader, BoardEmpty, BoardList, BoardListSkeleton, StickyAside, PersonPill,
  VerifyToScore,
  type Phase, type BoardEntry,
} from "./shared";
import { pointsRaceFor } from "@/lib/seasonLineup";
import { showCircleTip } from "@/lib/compScoring";

interface ClaimerRef { root: string; username: string | null; referred: boolean; gG: number; big?: boolean }
interface Participant {
  root: string; username: string | null;
  reach: number; reachPts?: number; bigReach?: number; claims: number; claimPts?: number; refs: number;
  shopDays?: number; shopPts?: number;
  depth: number; depthFresh?: number; downline: number; base: number;
  score: number; circleCut?: number; dropsClaimed: number; gDropped: number;
  rank: number; prizeG: number; claimers: ClaimerRef[];
}
interface Stats { gCirculated: number; drops: number; claims: number; referredUsers: number }
interface Data {
  ok: boolean;
  phase: Phase;
  stats: Stats;
  config: {
    id?: string;
    startsAt: number; endsAt: number; potWei: string; tiers: number[]; minDropWei: string | null;
    downlineWeights: number[] | null; legacyDownlineWeights?: number[] | null;
    bigDropWei?: string | null; bigDropPoints?: number | null; referralBonusWeight: number | null;
    circleOverlap?: number | null;
    shopDayPoints?: number | null; shopMinWei?: string | null; shopMaxDays?: number | null;
  };
  participants: Participant[];
  you: (Participant & { rank: number | null }) | null;
}

/** A finished race's saved standings (GET /api/comp/final). */
interface PastBoard {
  id: string; startsAt: number; endsAt: number; savedAt: number; tiers: number[];
  referralBonusWeight?: number | null;
  participants: Participant[];
}
interface PastData { ok: boolean; board: PastBoard | null; you: Participant | null }

function toEntries(participants: Participant[]): BoardEntry[] {
  return participants.map((p) => ({
    root: p.root,
    username: p.username,
    rank: p.rank,
    sub: `${p.reach} reached · ${p.claims} claimed · ${p.gDropped.toLocaleString()} G$ moved`,
    value: fmtScore(p.score),
    unit: p.score === 1 ? "point" : "points",
    tags: (p.refs > 0 || p.depth > 0) ? (
      <span className="hidden sm:inline-flex items-center gap-1.5 shrink-0">
        {p.refs > 0 && (
          <span title={`Referred ${p.refs} ${p.refs === 1 ? "person" : "people"}`}
            className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-1 text-xs/none text-nav-muted">
            <UserPlus className="w-3 h-3" strokeWidth={2} /> {p.refs}
          </span>
        )}
        {p.depth > 0 && (
          <span title={`+${fmtScore(p.depth)} network bonus from ${p.downline} downline`}
            className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-1 text-xs/none text-nav-muted">
            <Network className="w-3 h-3" strokeWidth={2} /> +{fmtScore(p.depth)}
          </span>
        )}
      </span>
    ) : undefined,
  }));
}

/**
 * The last finished race's final standings, once the config has moved on to the
 * next race. Loaded once; a failure just leaves the switch out.
 */
function usePastBoard(address?: string) {
  const [past, setPast] = useState<PastData | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/comp/final${address ? `?address=${address}` : ""}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PastData | null) => { if (live) setPast(d); })
      .catch(() => {});
    return () => { live = false; };
  }, [address]);
  return past;
}

interface Props {
  address?: string;
  myLink: string;
  onSwitch: () => void;
  onSignIn?: () => void;
  /** Reports the competition phase up to the page header, with optional words for the pill. */
  onPhase?: (p: Phase, label?: string | null) => void;
  /** The page's run-up banner already shows the start countdown. */
  runUp?: boolean;
  /** The sponsored invite bonus, when it is the current referral competition. */
  inviteBonus?: { bonusG: number; sponsor: string } | null;
}

// The POINTS competition: drop + claim + refer + downline network bonus, top-N
// split the pot. Only mounted while its tab is selected, so switching tabs never
// pays for the other board's computation.
export function PointsBoard({ address, myLink, onSwitch, onSignIn, onPhase, runUp, inviteBonus }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [howOpen, setHowOpen] = useState(false);

  const load = useCallback((force = false) => {
    const p = new URLSearchParams();
    if (address) p.set("address", address);
    if (force) p.set("_", String(Date.now()));
    const q = p.toString() ? `?${p}` : "";
    return fetch(`/api/comp/leaderboard${q}`, force ? { cache: "reload" } : undefined)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { setData(d); setFailed(false); })
      // A failed refresh keeps the board; a failed first load says so.
      .catch(() => setFailed(true));
  }, [address]);
  useEffect(() => { load(); }, [load]);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    await Promise.all([load(true), new Promise((r) => setTimeout(r, 500))]);
    setRefreshing(false);
  }

  const now = useNow();
  const cfg = data?.config;
  const serverPhase: Phase = data?.phase ?? "upcoming";
  // Board data is CDN-cached for up to two minutes. Past the start time, trust the
  // clock so nobody sees "Starts in 00:00" while the season is already running.
  const phase: Phase = serverPhase === "upcoming" && cfg && now >= cfg.startsAt && now < cfg.endsAt ? "live" : serverPhase;
  // And fetch fresh (cache-busted) data the moment the season opens.
  const startsAt = cfg?.startsAt;
  useEffect(() => {
    if (!startsAt) return;
    const ms = startsAt * 1000 - Date.now();
    if (ms <= 0 || ms > 2 ** 31 - 1) return;
    const t = setTimeout(() => { load(true); }, ms + 1500);
    return () => clearTimeout(t);
  }, [startsAt, load]);
  // Which race this is, and the break before the next one (race 1 ends 20 Dec,
  // race 2 starts 23 Dec, 9 am): between them the board says so instead of "ended".
  const raceStart = cfg?.startsAt;
  const race = useMemo(() => (raceStart ? pointsRaceFor(raceStart) : null), [raceStart]);
  const onBreak = phase === "ended" && !!race?.next && now < race.next.opens;
  const nextOpens = onBreak ? race!.next!.opens : 0;
  useEffect(() => {
    if (data) onPhase?.(phase, onBreak ? `Break · ${race!.next!.label} starts ${race!.next!.short}` : null);
  }, [data, phase, onPhase, onBreak, race]);
  usePoll(load, !cfg || now < cfg.endsAt + 300);
  // When the next race opens, fetch again so its board replaces this one.
  useEffect(() => {
    const ms = nextOpens * 1000 - Date.now();
    if (!nextOpens || ms <= 0 || ms > 2 ** 31 - 1) return;
    const t = setTimeout(() => { load(true); }, ms + 60_000);
    return () => clearTimeout(t);
  }, [nextOpens, load]);

  const target = cfg ? (now < cfg.startsAt ? cfg.startsAt : cfg.endsAt) : 0;
  const potWei = cfg?.potWei ?? "0";
  const tiers = cfg?.tiers ?? [];
  const winners = tiers.length;
  const minDropG = cfg?.minDropWei ? Math.round(Number(cfg.minDropWei) / 1e18) : 0;
  const dw = cfg?.downlineWeights ?? [0.25, 0.1];
  const l1Pct = Math.round((dw[0] ?? 0) * 100), l2Pct = Math.round((dw[1] ?? 0) * 100);
  // Your older team (referred before this season) counts for less, when set.
  const lw = cfg?.legacyDownlineWeights ?? null;
  const oldL1Pct = lw ? Math.round((lw[0] ?? 0) * 100) : null, oldL2Pct = lw ? Math.round((lw[1] ?? 0) * 100) : null;
  const splitTeam = oldL1Pct !== null && (oldL1Pct !== l1Pct || oldL2Pct !== l2Pct);
  const circleOn = typeof cfg?.circleOverlap === "number";
  // Activating your team is the point of the team bonus; the closed-circle rule
  // only bites when a team plays with nobody else, so say how to keep it whole.
  const teamTip = circleOn ? <> Get them dropping and claiming with everyone, not only with each other, and their points count for you in full.</> : null;
  const bigDropG = cfg?.bigDropWei ? Math.round(Number(cfg.bigDropWei) / 1e18) : 0;
  const bigPts = cfg?.bigDropPoints ?? 1;
  const hasBig = bigDropG > 0 && bigPts > 1;
  const refWeight = cfg?.referralBonusWeight ?? 1;
  const refPts = `${refWeight} point${refWeight === 1 ? "" : "s"}`;
  // Shop points: a little for paying a shop with G$, since shops aren't near everyone.
  const shopDayPts = cfg?.shopDayPoints ?? 0;
  const shopMaxDays = cfg?.shopMaxDays ?? 5;
  const shopOn = shopDayPts > 0 && shopMaxDays > 0;
  const shopMinG = cfg?.shopMinWei ? Math.round(Number(cfg.shopMinWei) / 1e18) : 50;
  const plural = (n: number) => `${fmtScore(n)} point${n === 1 ? "" : "s"}`;
  const stats = data?.stats;
  const other = useOtherStanding(inviteBonus ? "/api/comp/invite-bonus" : "/api/comp/referrals", address);
  const you = data?.you ?? null;
  // Stable unless the data changes — the memos below key on it, and a fresh
  // [] every render made them all recompute on every render.
  const participants = useMemo(() => data?.participants ?? [], [data]);

  // One batched profile request for every row's avatar, instead of one per row.
  const addresses = useMemo(() => participants.map((p) => p.root), [participants]);
  useProfiles(addresses);

  const entries: BoardEntry[] = useMemo(() => toEntries(participants), [participants]);

  const byRoot = useMemo(() => new Map(participants.map((p) => [p.root, p])), [participants]);
  const loading = !data;

  // The previous race's final standings, shown with a switch on the board once
  // the config has moved on to the next race (race 1 while race 2 runs).
  const pastData = usePastBoard(address);
  const past = pastData?.board && cfg?.id && pastData.board.id !== cfg.id ? pastData.board : null;
  const pastRace = useMemo(() => (past ? pointsRaceFor(past.startsAt) : null), [past]);
  const pastLabel = pastRace?.label ?? "Last race";
  const [view, setView] = useState<"now" | "past">("now");
  const showPast = view === "past" && !!past;
  const pastEntries = useMemo(() => (past ? toEntries(past.participants) : []), [past]);
  const pastByRoot = useMemo(() => new Map((past?.participants ?? []).map((p) => [p.root, p])), [past]);
  const pastYou = past ? pastData?.you ?? null : null;

  const details = (p: Participant, weight = refWeight) => (
    <>
      <div className="flex flex-wrap gap-2">
        <Chip tone="surface">{fmtScore(p.reachPts ?? p.reach)} drop pts{p.bigReach ? ` · ${p.bigReach} big` : ""}</Chip>
        <Chip tone="surface">{fmtScore(p.claimPts ?? p.claims)} claim pts</Chip>
        <Chip tone="surface">{fmtScore(p.refs * weight)} referral pts</Chip>
        {(p.shopPts ?? 0) > 0 && <Chip tone="surface">{fmtScore(p.shopPts!)} shop pts</Chip>}
        {p.depth > 0 && <Chip tone="surface">+{fmtScore(p.depth)} team · {p.downline}{p.depthFresh ? ` · ${fmtScore(p.depthFresh)} from this season` : ""}</Chip>}
        {p.prizeG > 0 && <Chip tone="brand" icon={<Gift strokeWidth={2} />}>In the money · {p.prizeG.toLocaleString()} G$</Chip>}
      </div>
      {/* Only the player themselves sees this, and only when it matters. */}
      {!showPast && p.root === you?.root && showCircleTip(p.circleCut ?? 0, p.base) && (
        <p className="text-sm/[150%] text-nav-muted">
          <span className="text-heading">Want more points?</span> You and your friends mostly play with each other, so those
          drops and claims count for less. Drop for and claim from new people too, and they count for more.
        </p>
      )}
      <div>
        <p className="text-sm/none text-nav-muted mb-3">Claimed their drops · {p.claimers.length}</p>
        <div className="flex flex-wrap gap-2">
          {p.claimers.map((c) => (
            <PersonPill
              key={c.root}
              root={c.root}
              username={c.username}
              active={c.referred}
              title={c.referred ? "Referred by them" : undefined}
              mark={c.referred ? <Star className="w-3.5 h-3.5 fill-current" strokeWidth={2} /> : undefined}
            />
          ))}
          {p.claimers.length === 0 && <span className="text-sm/none text-nav-muted">No claims on their drops yet.</span>}
        </div>
      </div>
    </>
  );

  if (failed && !data) {
    return (
      <div className="bg-white rounded-3xl p-8 flex flex-col items-center text-center gap-4 shadow-[0px_0px_12px_0px_#0000000A]" role="alert">
        <p className="text-lg/none text-heading">Couldn&apos;t load the board</p>
        <p className="text-sm/[145%] text-nav-muted">Check your connection and try again.</p>
        <button type="button" onClick={() => { void refresh(); }} disabled={refreshing}
          className="h-11 px-6 rounded-full bg-brand text-white text-sm/none cursor-pointer hover:bg-brand/90 disabled:opacity-70">
          {refreshing ? "Trying…" : "Try again"}
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.4fr] gap-6 lg:gap-12 items-start">
        {/* ── Left: overview + you (stays in view on desktop) ───────────────── */}
        <StickyAside className="flex flex-col gap-6 min-w-0">
          <section className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 flex flex-col gap-y-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-y-3 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2 rounded-full bg-brand-soft text-brand px-3.5 py-2.5 text-sm/none">
                    <Trophy className="w-[18px] h-[18px]" strokeWidth={2} /> Points competition
                  </span>
                  {race && (
                    <span className="inline-flex items-center rounded-full bg-surface text-heading px-3.5 py-2.5 text-sm/none">
                      {race.label} · {race.dates}
                    </span>
                  )}
                </div>
                {loading ? (
                  <Skeleton className="h-8 w-40 mt-1" />
                ) : (
                  <p className="text-[28px]/none lg:text-[32px]/none text-heading">
                    {fmtG(potWei)} <span className="text-nav-muted">G$</span>
                  </p>
                )}
                {loading ? <Skeleton className="h-[14px] w-40" /> : (
                  <p className="text-sm/none text-nav-muted">{race ? `Prize pool for ${race.label.toLowerCase()}` : "Prize pool"} · top {winners} share it</p>
                )}
              </div>
            </div>

            <p className="text-sm/[150%] text-nav-muted">
              Move real G$ to real people. Earn points by <span className="text-heading">dropping</span>,{" "}
              <span className="text-heading">claiming</span> and <span className="text-heading">referring</span>
              {shopOn ? <>, plus a little for <span className="text-heading">paying at shops</span></> : null}, and a bonus
              from everyone you bring in.
            </p>

            {runUp && phase === "upcoming" ? null : loading ? (
              <div className="flex gap-2 lg:gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="flex-1 h-[68px] rounded-2xl" />)}</div>
            ) : onBreak ? (
              <div className="flex flex-col gap-y-3">
                <Countdown phase="upcoming" target={race!.next!.opens} now={now} label={`${race!.label} is over. ${race!.next!.label} starts in`} />
                <p className="text-sm/[150%] text-nav-muted">
                  {race!.paid ? `${race!.label} winners are paid on ${race!.paid}. ` : ""}
                  Everyone starts {race!.next!.label.toLowerCase()} from zero points, so anyone can win it.
                </p>
              </div>
            ) : phase === "ended" && race ? (
              <div className="flex flex-col gap-y-3">
                <Countdown phase="ended" target={target} now={now} label={`${race.label} has ended`} endedTitle="Final standings are in" />
                {race.paid && <p className="text-sm/[150%] text-nav-muted">The top {winners} are checked for fair play and paid on {race.paid}, straight to their GoodDrops wallet.</p>}
              </div>
            ) : (
              <Countdown phase={phase} target={target} now={now} />
            )}

            {/* Live stats */}
            <div className="grid grid-cols-2 gap-3">
              {stats ? (
                <>
                  <StatCard icon={<Coins className="w-5 h-5" strokeWidth={1.75} />} value={stats.gCirculated.toLocaleString()} label="G$ circulated" />
                  <StatCard icon={<MapPin className="w-5 h-5" strokeWidth={1.75} />} value={stats.drops.toLocaleString()} label="Drops" />
                  <StatCard icon={<Target className="w-5 h-5" strokeWidth={1.75} />} value={stats.claims.toLocaleString()} label="Claims" />
                  <StatCard icon={<UserPlus className="w-5 h-5" strokeWidth={1.75} />} value={stats.referredUsers.toLocaleString()} label="Referred" />
                </>
              ) : (
                [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[72px] rounded-2xl" />)
              )}
            </div>

            {/* Prizes */}
            {tiers.length > 0 && (
              <div>
                <p className="text-sm/none text-nav-muted mb-3">Prizes · top {winners}</p>
                <div className="flex flex-wrap gap-2">
                  {tiers.map((g, i) => (
                    <Chip key={i} tone={i < 3 ? "brand" : "surface"}>
                      {ordinal(i + 1)} · {g.toLocaleString()} G$
                    </Chip>
                  ))}
                </div>
              </div>
            )}

            {/* Shop points: easy to miss inside "How to play", so they get their own place */}
            {shopOn && phase !== "ended" && !onBreak && (
              <div className="rounded-2xl bg-surface p-4 flex flex-col gap-y-3">
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 shrink-0 rounded-full bg-white flex items-center justify-center text-brand">
                    <Store className="w-5 h-5" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-base/[130%] text-heading">Buy from a shop, get {plural(shopDayPts)}</p>
                    <p className="text-sm/[150%] text-nav-muted mt-1">
                      Pay a shop on GoodDrops at least <span className="text-heading">{shopMinG.toLocaleString()} G$</span> and
                      you get {plural(shopDayPts)} for that day, up to <span className="text-heading">{plural(shopDayPts * shopMaxDays)}</span> this
                      race. Tap a shop on the map, go there and pay from the app.
                    </p>
                  </div>
                </div>
                <Link href="/" className="self-start h-10 px-4 rounded-full bg-white border border-line text-sm/none text-heading inline-flex items-center hover:bg-nav-controls motion-safe:transition-colors">
                  Find a shop on the map
                </Link>
              </div>
            )}

            {/* How to play — collapsible to keep the card short */}
            {cfg && (
              <HowToPlay title="How to play" open={howOpen} onToggle={() => setHowOpen((v) => !v)}>
                <ol className="flex flex-col gap-y-4">
                  <HowStep n={1}><b>Drop</b> G$ around town{minDropG > 0 ? <> (at least <b>{minDropG.toLocaleString()} G$</b> a drop)</> : ""} and get people to claim it. Each <b>different person</b> who claims your drop is <b>1 point</b>{hasBig ? <>, or <b>{bigPts} points</b> if they claimed a drop of <b>{bigDropG.toLocaleString()} G$ or more</b></> : ""}.</HowStep>
                  <HowStep n={2}><b>Claim</b> other people&apos;s drops too. Each <b>different person</b> whose drop you claim is <b>1 point</b>.</HowStep>
                  <HowStep n={3}><b>Refer</b> new people with your link. Each friend who joins, verifies and plays is <b>{refPts}</b>.{inviteBonus ? <> They also get <b>{inviteBonus.bonusG.toLocaleString()} G$</b> from {inviteBonus.sponsor} while spots last.</> : null}</HowStep>
                  {shopOn && (
                    <HowStep n={4}><b>Pay at a shop</b> on GoodDrops with G$ (at least <b>{shopMinG.toLocaleString()} G$</b>). Each day you pay is <b>{plural(shopDayPts)}</b>, up to <b>{plural(shopDayPts * shopMaxDays)}</b> this race. Paying your own shop doesn&apos;t count.</HowStep>
                  )}
                  {splitTeam && !oldL1Pct && !oldL2Pct ? (
                    <HowStep n={shopOn ? 5 : 4}><b>Grow a team.</b> For friends you bring in <b>this season</b>, you earn <b>{l1Pct}%</b> of the points they score and <b>{l2Pct}%</b> of what their own referrals score. People you referred before this season no longer add team points.{teamTip}</HowStep>
                  ) : splitTeam ? (
                    <HowStep n={shopOn ? 5 : 4}><b>Grow a team.</b> For friends you bring in <b>this season</b>, you earn <b>{l1Pct}%</b> of the points they score and <b>{l2Pct}%</b> of what their own referrals score. Your older team still counts, at <b>{oldL1Pct}%</b> and <b>{oldL2Pct}%</b>, so new players can win too.{teamTip}</HowStep>
                  ) : (
                    <HowStep n={shopOn ? 5 : 4}><b>Grow a team.</b> You also earn <b>{l1Pct}%</b> of the points your referrals score, and <b>{l2Pct}%</b> of the points their referrals score.{teamTip}</HowStep>
                  )}
                </ol>
                <p className="text-sm/[150%] text-nav-muted">
                  Each person counts once for a drop and once for a claim, so the way to climb is to reach and claim with as many
                  <span className="text-heading"> different</span> people as you can. Both sides of every drop must be
                  GoodDollar-verified. Prizes for the top {winners} are paid to your wallet when the competition ends.
                </p>
                <div className="rounded-2xl bg-surface p-4">
                  <p className="text-sm/none text-heading mb-3">Fair play</p>
                  <ul className="flex flex-col gap-y-2 text-sm/[150%] text-nav-muted list-disc pl-5 marker:text-nav-muted/60">
                    <li>One person, one account. Every player is a verified real person.</li>
                    <li>Hide drops and find them for real, where you are.</li>
                    {circleOn && (
                      <li>
                        Play with your friends and the people you invite, and with new people too. Only a group that keeps
                        to itself earns less from each other&apos;s drops and claims.
                      </li>
                    )}
                    <li>
                      We check the top {winners} before prizes are paid. Points from organised farming, shared accounts or faked
                      locations can be removed, and a player who breaks these rules can lose their prize.
                    </li>
                  </ul>
                </div>
              </HowToPlay>
            )}
          </section>

          {address && (
            <VerifyToScore body="Your drops, finds and friends only count once you're verified with GoodDollar. It's free and takes about a minute." />
          )}

          {/* Your invite link + position */}
          {address ? (
            <section className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 flex flex-col gap-y-5">
              <h2 className="text-xl/none text-heading">Your invite link</h2>
              <InviteLink myLink={myLink} />
              {loading ? (
                <Skeleton className="h-10 w-48" />
              ) : you ? (
                <div className="flex flex-wrap gap-2">
                  <Chip tone={you.rank ? "brand" : "surface"} icon={<Trophy strokeWidth={2} />}>
                    {you.rank ? `You're ${ordinal(you.rank)}` : "Not on the board yet"}
                  </Chip>
                  <Chip>{fmtScore(you.score)} pt{you.score === 1 ? "" : "s"}</Chip>
                  <Chip>{you.reach} reached</Chip>
                  <Chip>{you.claims} claimed</Chip>
                  {you.refs > 0 && <Chip>{you.refs} referred</Chip>}
                  {(you.shopDays ?? 0) > 0 && <Chip>{you.shopDays} shop day{you.shopDays === 1 ? "" : "s"}</Chip>}
                  {you.depth > 0 && <Chip>+{fmtScore(you.depth)} network</Chip>}
                  {you.prizeG > 0 && (
                    <Chip tone="brand" icon={<Gift strokeWidth={2} />}>In the money · {you.prizeG.toLocaleString()} G$</Chip>
                  )}
                </div>
              ) : null}
              <CrossLink
                label="Referral competition"
                icon={<UserPlus className="w-5 h-5" strokeWidth={1.75} />}
                standing={other}
                detail={inviteBonus
                  ? (other?.count ? `${other.count} friend${other.count === 1 ? "" : "s"} brought in there` : `Friends you invite get ${inviteBonus.bonusG.toLocaleString()} G$ from ${inviteBonus.sponsor}`)
                  : other?.rank ? `${fmtG(other.earnedWei)} G$ earned there` : "Earn G$ for every friend you bring"}
                onSwitch={onSwitch}
              />
            </section>
          ) : (
            <SignInCard body="Sign in to get your invite link and join the competition." onSignIn={onSignIn} />
          )}
        </StickyAside>

        {/* ── Right: the board ─────────────────────────────────────────────── */}
        {/* overflow-clip, not hidden: hidden would stop your pinned row sticking. */}
        <section id="comp-board" className="scroll-mt-28 bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] overflow-clip min-w-0">
          {past && (
            <div className="px-6 pt-6">
              <div role="tablist" aria-label="Which race" className="bg-surface rounded-full p-1 flex w-full sm:w-fit">
                {([["now", race ? race.label : "This race"], ["past", `${pastLabel} · final`]] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="tab"
                    aria-selected={(v === "past") === showPast}
                    onClick={() => setView(v)}
                    className={`h-10 flex-1 sm:flex-none px-5 rounded-full text-sm/none whitespace-nowrap cursor-pointer motion-safe:transition-colors
                      ${(v === "past") === showPast ? "bg-brand text-white" : "text-nav-muted hover:text-heading"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {showPast ? (
            <>
              <div className="px-6 pt-6 flex flex-col gap-y-3">
                <h2 className="text-xl/none text-heading">{pastLabel} final standings</h2>
                <p className="text-sm/[150%] text-nav-muted">
                  The board as it stood when {pastLabel.toLowerCase()}{pastRace ? ` closed (${pastRace.dates})` : " closed"}.
                  The top {past!.tiers.length} are checked for fair play before prizes are paid{pastRace?.paid ? `, on ${pastRace.paid}` : ""}.
                </p>
                {address && (
                  <div className="flex flex-wrap gap-2">
                    <Chip tone={pastYou ? "brand" : "surface"} icon={<Trophy strokeWidth={2} />}>
                      {pastYou ? `You finished ${ordinal(pastYou.rank)}` : `You weren't on the ${pastLabel.toLowerCase()} board`}
                    </Chip>
                    {pastYou && <Chip>{fmtScore(pastYou.score)} pt{pastYou.score === 1 ? "" : "s"}</Chip>}
                    {pastYou && pastYou.prizeG > 0 && (
                      <Chip tone="brand" icon={<Gift strokeWidth={2} />}>{pastYou.prizeG.toLocaleString()} G$ prize</Chip>
                    )}
                  </div>
                )}
              </div>
              <div className="pt-2">
                {pastEntries.length === 0 ? (
                  <BoardEmpty title={`No one scored in ${pastLabel.toLowerCase()}`} body="There are no final standings to show." />
                ) : (
                  <div className="pb-1">
                    <BoardList
                      key="past"
                      entries={pastEntries}
                      meRoot={pastYou?.root ?? null}
                      details={(root) => details(pastByRoot.get(root)!, past!.referralBonusWeight ?? refWeight)}
                      anchorId="comp-board"
                    />
                  </div>
                )}
              </div>
            </>
          ) : (
          <>
          <BoardHeader
            title="Leaderboard"
            count={participants.length}
            countLabel="players"
            refreshing={refreshing}
            onRefresh={refresh}
            loading={loading}
            stale={failed && !!data}
          />
          {loading ? (
            <BoardListSkeleton />
          ) : entries.length === 0 ? (
            <BoardEmpty
              title={phase === "ended" ? "No one scored in this race" : "Nobody on the board yet"}
              body={phase === "live" ? "Drop G$ for people, claim other drops and refer friends to get on the board."
                : phase === "ended" ? (onBreak ? `${race!.next!.label} starts ${race!.next!.short}. Everyone starts from zero.` : "This race has finished.")
                : "The race hasn't started yet. Points count from the start time."}
            />
          ) : (
            <div className="pb-1">
              <BoardList
                key="now"
                entries={entries}
                meRoot={you?.root ?? null}
                details={(root) => details(byRoot.get(root)!)}
                anchorId="comp-board"
              />
            </div>
          )}
          </>
          )}
        </section>
      </div>

    </>
  );
}
