"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useProfiles } from "@/hooks/useProfile";
import { Users, UserPlus, Coins, Gift, Check, Trophy, AlertCircle, Ticket, History } from "lucide-react";
import { ordinal } from "@/app/leaderboard/components/RankBadge";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import {
  fmtG, useNow, usePoll,
  Countdown, HowStep, HowToPlay, StatCard, Chip, InviteLink, SignInCard, CrossLink, useOtherStanding,
  BoardHeader, BoardEmpty, BoardList, BoardListSkeleton, StickyAside, PersonPill,
  type Phase, type BoardEntry,
} from "./shared";

type Bonus = "owed" | "sending" | "paid" | null;
interface InviteeRef { root: string; username: string | null; at: number; bonus: Bonus }
interface Participant { root: string; username: string | null; count: number; welcomed: number; rank: number; invitees: InviteeRef[] }
interface Stats { referrals: number; referrers: number; slots: number; slotsUsed: number; paidWei: string; potWei: string }
interface Data {
  ok: boolean;
  phase: Phase;
  stats: Stats;
  config: { startsAt: number; endsAt: number; potWei: string; perInviteWei: string; bonusG: number; sponsor: string };
  participants: Participant[];
  you: (Omit<Participant, "rank"> & { rank: number | null; bonus: Bonus }) | null;
}

interface Props {
  address?: string;
  myLink: string;
  onSwitch: () => void;
  onSignIn?: () => void;
  onPhase?: (p: Phase) => void;
  runUp?: boolean;
  /** Show the previous referral season's board, when there is one. */
  onShowPast?: () => void;
  /** Points a referral is worth in the points competition (for the cross-link). */
  refPoints?: number | null;
}

/**
 * The sponsored referral competition: every new person who joins through an
 * invite gets a G$ welcome from the sponsor's pot, first come first served.
 * The board shows who is bringing people in.
 */
export function InviteBonusBoard({ address, myLink, onSwitch, onSignIn, onPhase, runUp, onShowPast, refPoints }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [howOpen, setHowOpen] = useState(false);

  const load = useCallback((force = false) => {
    const p = new URLSearchParams();
    if (address) p.set("address", address);
    if (force) p.set("_", String(Date.now()));
    const q = p.toString() ? `?${p}` : "";
    return fetch(`/api/comp/invite-bonus${q}`, force ? { cache: "reload" } : undefined)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { setData(d); setFailed(false); })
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
  const stats = data?.stats;
  const slotsLeft = stats ? Math.max(0, stats.slots - stats.slotsUsed) : 0;
  const potGone = !!stats && stats.slots > 0 && slotsLeft === 0;
  const serverPhase: Phase = data?.phase ?? "upcoming";
  // Board data is CDN-cached briefly. Past the start time, trust the clock.
  const phase: Phase = serverPhase === "upcoming" && cfg && now >= cfg.startsAt && now < cfg.endsAt && !potGone ? "live" : serverPhase;
  const startsAt = cfg?.startsAt;
  useEffect(() => {
    if (!startsAt) return;
    const ms = startsAt * 1000 - Date.now();
    if (ms <= 0 || ms > 2 ** 31 - 1) return;
    const t = setTimeout(() => { load(true); }, ms + 1500);
    return () => clearTimeout(t);
  }, [startsAt, load]);
  useEffect(() => { if (data) onPhase?.(phase); }, [data, phase, onPhase]);
  usePoll(load, !cfg || now < cfg.endsAt + 300);

  const target = cfg ? (now < cfg.startsAt ? cfg.startsAt : cfg.endsAt) : 0;
  const bonusG = cfg?.bonusG ?? 0;
  const bonusText = `${bonusG.toLocaleString()} G$`;
  const sponsor = cfg?.sponsor || "GoodCash";
  const other = useOtherStanding("/api/comp/leaderboard", address);
  const you = data?.you ?? null;
  const participants = useMemo(() => data?.participants ?? [], [data]);
  const addresses = useMemo(() => participants.map((p) => p.root), [participants]);
  useProfiles(addresses);

  const entries: BoardEntry[] = useMemo(() => participants.map((p) => ({
    root: p.root,
    username: p.username,
    rank: p.rank,
    sub: p.welcomed > 0 ? `${p.welcomed} welcomed with ${bonusText}` : "No welcomes yet",
    value: p.count.toLocaleString(),
    unit: p.count === 1 ? "friend" : "friends",
  })), [participants, bonusText]);

  const byRoot = useMemo(() => new Map(participants.map((p) => [p.root, p])), [participants]);
  const loading = !data;

  const details = (p: Participant) => (
    <div>
      <p className="text-sm/none text-nav-muted mb-3">Brought in · {p.count}</p>
      <div className="flex flex-wrap gap-2">
        {p.invitees.map((iv) => (
          <PersonPill
            key={iv.root}
            root={iv.root}
            username={iv.username}
            active={iv.bonus !== null}
            title={iv.bonus === "paid" ? `Got ${bonusText} from ${sponsor}` : iv.bonus ? `${bonusText} on its way` : "Joined after the spots ran out"}
            mark={iv.bonus !== null ? <Check className="w-3.5 h-3.5" strokeWidth={2} /> : undefined}
          />
        ))}
      </div>
    </div>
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
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.4fr] gap-6 lg:gap-12 items-start">
      <StickyAside className="flex flex-col gap-6 min-w-0">
        <section className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] overflow-hidden flex flex-col">
          {/* The sponsor, first and unmissable: this whole competition is theirs. */}
          <div className="bg-brand text-white px-6 py-5 flex flex-col gap-y-2">
            <span className="text-xs/none uppercase tracking-[0.14em] text-white/70">Proudly sponsored by</span>
            <span className="text-[26px]/none">{sponsor}</span>
            <span className="text-sm/[145%] text-white/80">
              {sponsor} is the sole sponsor of this competition. Every welcome is paid from their {cfg ? fmtG(cfg.potWei) : "…"} G$ pot.
            </span>
          </div>

          <div className="p-6 flex flex-col gap-y-6">
            <div className="flex flex-col gap-y-3 min-w-0">
              <span className="inline-flex items-center gap-2 self-start rounded-full bg-brand-soft text-brand px-3.5 py-2.5 text-sm/none">
                <UserPlus className="w-[18px] h-[18px]" strokeWidth={2} /> Referral competition
              </span>
              {loading ? <Skeleton className="h-8 w-48 mt-1" /> : (
                <p className="text-[28px]/none lg:text-[32px]/none text-heading">
                  {bonusText} <span className="text-nav-muted">per friend</span>
                </p>
              )}
              {loading ? <Skeleton className="h-[14px] w-56" /> : (
                <p className="text-sm/none text-nav-muted">{stats?.slots.toLocaleString()} spots · first come, first served</p>
              )}
            </div>

            {loading ? (
              <div className="flex flex-col gap-y-2.5"><Skeleton className="h-[14px] w-full" /><Skeleton className="h-[14px] w-5/6" /></div>
            ) : (
              <p className="text-sm/[150%] text-nav-muted">
                Invite someone new to GoodDrops and <span className="text-heading">they get {bonusText}</span> from {sponsor} the
                moment their invite counts. You help a friend start with real G$, and every friend you bring also
                earns you points in the points competition.
              </p>
            )}

            {runUp && phase === "upcoming" ? null : loading ? (
              <div className="flex gap-2 lg:gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="flex-1 h-[68px] rounded-2xl" />)}</div>
            ) : (
              <Countdown phase={phase} target={target} now={now} />
            )}

            {potGone && (
              <div className="flex items-start gap-3 rounded-2xl bg-streak-bg p-4">
                <AlertCircle className="w-5 h-5 text-streak shrink-0 mt-0.5" strokeWidth={2} />
                <p className="text-sm/[150%] text-heading">
                  All {stats!.slots} welcomes have been given. Thank you, {sponsor}! Friends you invite still count for your points.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              {stats ? (
                <>
                  <StatCard icon={<Gift className="w-5 h-5" strokeWidth={1.75} />} value={stats.slotsUsed.toLocaleString()} label="Friends welcomed" />
                  <StatCard icon={<Ticket className="w-5 h-5" strokeWidth={1.75} />} value={slotsLeft.toLocaleString()} label="Spots left" />
                  <StatCard icon={<Coins className="w-5 h-5" strokeWidth={1.75} />} value={fmtG(stats.paidWei)} label="G$ sent" />
                  <StatCard icon={<Users className="w-5 h-5" strokeWidth={1.75} />} value={stats.referrers.toLocaleString()} label="Inviters" />
                </>
              ) : (
                [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[72px] rounded-2xl" />)
              )}
            </div>

            {cfg && (
              <HowToPlay title="How it works" open={howOpen} onToggle={() => setHowOpen((v) => !v)}>
                <ol className="flex flex-col gap-y-4">
                  <HowStep n={1}>Share your invite link with someone who hasn&apos;t used GoodDrops before.</HowStep>
                  <HowStep n={2}>They sign up through it, verify with GoodDollar (one face scan) and find or hide their first drop.</HowStep>
                  <HowStep n={3}>That&apos;s it: <b>{bonusText}</b> from {sponsor} is sent straight to their wallet.</HowStep>
                  <HowStep n={4}>There are <b>{stats?.slots.toLocaleString() ?? "…"} welcomes</b> in total, given in the order friends qualify. When they&apos;re gone, they&apos;re gone.</HowStep>
                </ol>
                <p className="text-sm/[150%] text-nav-muted">
                  Each person can be welcomed once, and only if they&apos;re new to GoodDrops. Nobody can invite themselves.
                  Every friend you bring is also worth {refPoints ? <b>{refPoints} points</b> : "points"} to you in the points competition.
                </p>
              </HowToPlay>
            )}
          </div>
        </section>

        {address ? (
          <section className="bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6 flex flex-col gap-y-5">
            <h2 className="text-xl/none text-heading">Your invite link</h2>
            <InviteLink myLink={myLink} />
            {loading ? <Skeleton className="h-10 w-48" /> : you ? (
              <div className="flex flex-wrap gap-2">
                <Chip tone={you.rank ? "brand" : "surface"} icon={<Trophy strokeWidth={2} />}>
                  {you.rank ? `You're ${ordinal(you.rank)}` : "Not on the board yet"}
                </Chip>
                <Chip>{you.count} friend{you.count === 1 ? "" : "s"} brought in</Chip>
                {you.welcomed > 0 && <Chip tone="brand" icon={<Check strokeWidth={2} />}>{you.welcomed} welcomed</Chip>}
                {you.bonus && (
                  <Chip tone="streak" icon={<Gift strokeWidth={2} />}>
                    {you.bonus === "paid" ? `You got ${bonusText} from ${sponsor}` : `Your ${bonusText} is on its way`}
                  </Chip>
                )}
              </div>
            ) : null}
            <CrossLink
              label="Points competition"
              icon={<Trophy className="w-5 h-5" strokeWidth={1.75} />}
              standing={other}
              detail={other?.rank ? `${other.score} points there` : refPoints ? `Every friend is ${refPoints} points there` : "Drop, claim and refer for a share of the pot"}
              onSwitch={onSwitch}
            />
          </section>
        ) : (
          <SignInCard body={`Sign in to get your invite link. Every new friend you bring gets ${bonusText || "G$"} from ${sponsor}.`} onSignIn={onSignIn} />
        )}

        {onShowPast && (
          <button
            type="button"
            onClick={onShowPast}
            className="self-start inline-flex items-center gap-2 text-sm/none text-nav-muted hover:text-heading cursor-pointer px-2"
          >
            <History className="w-4 h-4" strokeWidth={1.75} /> Last referral season&apos;s standings
          </button>
        )}
      </StickyAside>

      <section id="comp-board" className="scroll-mt-28 bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] overflow-clip min-w-0">
        <BoardHeader title="Top inviters" count={participants.length} countLabel="inviters" refreshing={refreshing} onRefresh={refresh} loading={loading} stale={failed && !!data} />
        {loading ? <BoardListSkeleton /> : entries.length === 0 ? (
          <BoardEmpty
            title="Nobody has brought a friend yet"
            body={phase === "live" ? `Be the first: share your link and your friend gets ${bonusText}.` : phase === "ended" ? "This competition has finished." : "It hasn't started yet. Friends count from the start time."}
          />
        ) : (
          <div className="pb-1">
            <BoardList entries={entries} meRoot={you?.root ?? null} details={(root) => details(byRoot.get(root)!)} anchorId="comp-board" />
          </div>
        )}
      </section>
    </div>
  );
}
