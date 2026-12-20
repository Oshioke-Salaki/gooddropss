"use client";
// What each Wrapped slide says and shows. The player (WrappedStory) decides
// which one is on screen; this file only draws one at a time.
import { Children, isValidElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { useProfile } from "@/hooks/useProfile";
import { kitLayers, parseKitId } from "@/lib/avatarKit";
import { badgeArtOrTier } from "@/components/profile/badgeArt";
import type { WrappedStats } from "@/lib/wrapped/stats";
import { distanceLike } from "@/lib/wrapped/stats";
import type { WrappedWords } from "@/lib/wrapped/copy";
import {
  displayName, fmtDay, fmtDuration, fmtHour, fmtIsoDay, fmtNum, fmtTime, fmtWeekday, guessOptions,
  hourBand, momentsFor, plural, summaryStats, COLORS, HOUR_BANDS, type HourBand, type SlideId,
} from "@/lib/wrapped/slides";
import { BankArt, ClockArt, Motif, PinsArt, PodiumArt, ReceiptArt, RouteArt, StampArt, TreasureArt, type MotifKind } from "./WrappedArt";
import s from "./wrapped.module.css";

export interface Theme { bg: string; ink: string; acc: string; motif: MotifKind }

const MOTIFS: Record<SlideId, MotifKind> = {
  intro: "confetti", first: "zigzag", firsthide: "stripes", guess: "dots", found: "rays", chest: "rays",
  travel: "contours", hourguess: "dots", rhythm: "rings", hid: "dots", fans: "confetti", shops: "stripes", cashout: "rays",
  moments: "grid", squad: "confetti", rank: "rays", persona: "rays", goals: "grid", share: "zigzag", rate: "dots",
};
export const THEMES = Object.fromEntries(
  (Object.keys(COLORS) as SlideId[]).map((k) => [k, { ...COLORS[k], motif: MOTIFS[k] }]),
) as Record<SlideId, Theme>;

export function themeStyle(t: Theme): CSSProperties {
  return { ["--bg" as string]: t.bg, ["--ink" as string]: t.ink, ["--acc" as string]: t.acc, ["--paper" as string]: "#FFFFFF" };
}

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Counts up to `to` once, quickly at first then settling. */
function useCountUp(to: number, ms = 1200): number {
  const [v, setV] = useState(() => (reducedMotion() ? to : 0));
  useEffect(() => {
    if (reducedMotion()) { setV(to); return; }
    let raf = 0;
    const t0 = performance.now() + 250;
    const tick = (t: number) => {
      const p = Math.max(0, Math.min(1, (t - t0) / ms));
      setV(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return v;
}

function Count({ to }: { to: number }) {
  const v = useCountUp(to);
  const shown = Number.isInteger(to) ? Math.round(v) : Math.round(v * 10) / 10;
  return <>{fmtNum(shown)}</>;
}

const I = (i: number): CSSProperties => ({ ["--i" as string]: i });

/** A headline whose words rise into place from behind a mask, one after another. */
function Title({ as: Tag = "h2", style, children }: { as?: "h1" | "h2"; style?: CSSProperties; children: ReactNode }) {
  const parts = Children.toArray(children);
  const text = parts.every((c) => typeof c === "string" || typeof c === "number") ? [parts.join("")] : parts;
  let n = 0;
  const word = (w: ReactNode, k: string) => (
    <span key={k} className={s.w}><span className={s.wi} style={{ ["--w" as string]: n++ }}>{w}</span></span>
  );
  return (
    <Tag className={s.title} style={style}>
      {text.flatMap((c, ci) =>
        typeof c === "string" || typeof c === "number"
          ? String(c).split(/(\s+)/).filter(Boolean).map((t, ti) => (/^\s+$/.test(t) ? " " : word(t, `${ci}-${ti}`)))
          : [isValidElement(c) ? word(c, `e${ci}`) : c])}
    </Tag>
  );
}
const stop = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onPointerUp: (e: React.PointerEvent) => e.stopPropagation() };

export interface ShareActions {
  onShare: () => void;
  onSave: () => void;
  onCopy: () => void;
  onReplay: () => void;
  /** Own Wrapped only: go to the rating card, back to the summary, or out. */
  onRate?: () => void;
  onBack?: () => void;
  onClose?: () => void;
  note: string;
}

interface Props {
  id: SlideId;
  stats: WrappedStats;
  words: WrappedWords;
  address: string;
  own: boolean;
  share: ShareActions;
  /** Slides you play (the guesses, the chest) call this once the answer has been shown. */
  onAnswered: () => void;
}

export function Slide({ id, stats: st, words, address, own, share, onAnswered }: Props) {
  const name = displayName(st, address);
  const you = own ? "you" : name;
  const quip = (k: keyof WrappedWords["quips"]) =>
    words.quips[k] ? <p className={`${s.quipBox} ${s.in}`} style={I(6)}>{words.quips[k]}</p> : null;
  const seed = parseInt(address.slice(2, 10), 16) || 7;
  const theme = THEMES[id];
  let ghost: string | null = null;

  let body: ReactNode = null;
  switch (id) {
    case "intro":
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? `Hey ${name}.` : `This is ${name}'s year.`}</p>
          <Title as="h1" style={{ ...I(1), fontSize: "max(40px, calc(var(--u) * 15))" }}>
            {own ? "Your" : "Their"} {st.year} on GoodDrops.
          </Title>
          <p className={`${s.sub} ${s.in}`} style={I(2)}>
            {st.activeDays > 1 ? `${st.activeDays} days out in the wild. Let's see what ${you} got up to.` : `Let's see what ${you} got up to.`}
          </p>
          <div className={s.art}>
            <div className={s.pop} style={{ ...I(3), position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
              <div style={{ position: "relative", width: "min(100%, calc(var(--u) * 64))", aspectRatio: "1" }}>
                <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "var(--acc)", boxShadow: "calc(var(--u) * 1.6) calc(var(--u) * 1.6) 0 #160F3A" }} />
                <div style={{ position: "absolute", inset: "8%" }}><FitAvatar address={address} /></div>
                <img src="/treasure-chest-lg.png" alt="" style={{ position: "absolute", right: "-10%", bottom: "-8%", width: "44%" }} />
              </div>
            </div>
          </div>
          <p className={`${s.kicker} ${s.in}`} style={{ ...I(5), marginTop: "calc(var(--u) * 4)", textAlign: "center" }}>Tap to start</p>
        </>
      );
      break;

    case "first": {
      const f = st.found.first!;
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>Where it all started</p>
          <Title as="h2" style={I(1)}>
            {own ? "Your" : "The"} first find of {st.year}: {fmtWeekday(f.at)}, {fmtDay(f.at)} at {fmtTime(f.at)}.
          </Title>
          <div className={s.art}><StampArt day={fmtDay(f.at)} city={f.city} /></div>
          {f.city && <p className={`${s.quipBox} ${s.in}`} style={I(6)}>{f.city}. Remember that walk?</p>}
        </>
      );
      break;
    }

    case "firsthide": {
      const h = st.firstHide!;
      const found = h.foundAfterSec !== null;
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>A moment worth keeping</p>
          <Title as="h2" style={I(1)}>The first drop {own ? "you" : "they"} ever hid.</Title>
          <div className={s.middle}>
            <div className={`${s.ticket} ${s.in}`} style={I(2)}>
              <div className={s.ticketMain}>
                <span className={s.ticketLabel}>{fmtWeekday(h.at)}</span>
                <span className={s.ticketDay}>{fmtDay(h.at)}</span>
                <span className={s.ticketTime}>{fmtTime(h.at)}</span>
                <span className={s.ticketLabel}>{h.city ?? "Somewhere special"}</span>
              </div>
              <div className={s.ticketStub}>
                <img src="/treasure-chest-lg.png" alt="" />
                <b style={{ fontSize: "max(18px, calc(var(--u) * 6))", letterSpacing: "-0.03em" }}>{fmtNum(h.g)} G$</b>
                {h.riddle && <span className={s.ticketLabel}>with a riddle</span>}
              </div>
            </div>
          </div>
          <p className={`${s.quipBox} ${s.in}`} style={I(5)}>
            {found
              ? `Someone found it ${fmtDuration(h.foundAfterSec!)} later. That was the start of something.`
              : "It was the start of something. Everyone remembers their first."}
          </p>
        </>
      );
      break;
    }

    case "guess":
      body = <Guess st={st} seed={seed} own={own} onAnswered={onAnswered} />;
      ghost = "?";
      break;

    case "found":
      ghost = fmtNum(st.found.count);
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>This year {you} found</p>
          <p className={`${s.huge} ${s.in}`} style={I(1)}><Count to={st.found.count} /><small>{plural(st.found.count, "drop")}</small></p>
          <div className={s.chips}>
            <span className={`${s.chip} ${s.chipFill} ${s.in}`} style={I(2)}><b><Count to={st.found.g} /></b> G$</span>
            {st.found.legendary > 0 && <span className={`${s.chip} ${s.in}`} style={I(3)}><b>{fmtNum(st.found.legendary)}</b> legendary</span>}
            {st.found.hunters > 1 && <span className={`${s.chip} ${s.in}`} style={I(4)}>from <b>{fmtNum(st.found.hunters)}</b> hiders</span>}
          </div>
          <div className={s.art}><TreasureArt coins={st.found.count} seed={seed} /></div>
          {quip("found")}
        </>
      );
      break;

    case "travel": {
      const like = distanceLike(st.travel.km);
      ghost = `${fmtNum(Math.round(st.travel.km))}`;
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>Between finds {you} covered at least</p>
          <p className={`${s.huge} ${s.in}`} style={I(1)}><Count to={Math.round(st.travel.km * 10) / 10} /><small>km</small></p>
          {like && (
            <p className={`${s.sub} ${s.in}`} style={I(2)}>
              That&apos;s about <span style={{ color: "var(--acc)" }}>{fmtNum(like.n)} {like.unit}</span>.
            </p>
          )}
          <div className={s.art}><RouteArt stops={st.travel.spots} seed={seed} /></div>
          <div className={`${s.chips} ${s.in}`} style={{ ...I(4), marginTop: 0, marginBottom: "calc(var(--u) * 3)" }}>
            <span className={s.chip}><b>{fmtNum(st.travel.spots)}</b> {plural(st.travel.spots, "place")}</span>
            {st.found.cities.length > 1 && <span className={s.chip}><b>{st.found.cities.length}</b> cities</span>}
            {st.travel.longestHopKm >= 1 && <span className={s.chip}>longest trip <b>{fmtNum(st.travel.longestHopKm)} km</b></span>}
          </div>
          {quip("travel")}
        </>
      );
      break;
    }

    case "rhythm": {
      const r = st.rhythm;
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? "Your" : "Their"} hunting hour</p>
          <p className={`${s.big} ${s.in}`} style={I(1)}>{fmtHour(r.topHour!)}</p>
          {r.topWeekday && <p className={`${s.sub} ${s.in}`} style={I(2)}>Most often on a {r.topWeekday}{r.topMonth ? `, busiest in ${r.topMonth}` : ""}.</p>}
          <div className={s.art}><ClockArt hour={r.topHour!} /></div>
          <div className={`${s.chips} ${s.in}`} style={{ ...I(4), marginTop: 0, marginBottom: "calc(var(--u) * 3)" }}>
            {r.fastestSec !== null && <span className={`${s.chip} ${s.chipFill}`}>fastest find <b>{fmtDuration(r.fastestSec)}</b></span>}
            {r.nightFinds > 0 && <span className={s.chip}><b>{fmtNum(r.nightFinds)}</b> after dark</span>}
            {r.busiestDay && r.busiestDay.finds > 1 && <span className={s.chip}><b>{r.busiestDay.finds}</b> on {fmtIsoDay(r.busiestDay.date)}</span>}
          </div>
          {quip("rhythm")}
        </>
      );
      break;
    }

    case "hid":
      ghost = fmtNum(st.hid.count);
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? "You" : "They"} hid</p>
          <p className={`${s.huge} ${s.in}`} style={I(1)}><Count to={st.hid.count} /><small>{plural(st.hid.count, "drop")}</small></p>
          <div className={s.chips}>
            {st.hid.g > 0 && <span className={`${s.chip} ${s.chipFill} ${s.in}`} style={I(2)}><b><Count to={st.hid.g} /></b> G$ given</span>}
            {st.hid.foundBy > 0 && <span className={`${s.chip} ${s.in}`} style={I(3)}>found by <b>{fmtNum(st.hid.foundBy)}</b> {plural(st.hid.foundBy, "person", "people")}</span>}
            {st.hid.riddles > 0 && <span className={`${s.chip} ${s.in}`} style={I(4)}><b>{fmtNum(st.hid.riddles)}</b> with a riddle</span>}
          </div>
          <div className={s.art}><PinsArt hid={st.hid.count} found={st.hid.found} /></div>
          {quip("hid")}
        </>
      );
      break;

    case "shops":
      ghost = "G$";
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? "You" : "They"} paid with G$ at shops</p>
          <p className={`${s.huge} ${s.in}`} style={I(1)}><Count to={st.shops.visits} /><small>{plural(st.shops.visits, "time")}</small></p>
          {st.shops.places > 1 && <p className={`${s.sub} ${s.in}`} style={I(2)}>Across {st.shops.places} different places.</p>}
          <div className={s.art}><ReceiptArt top={st.shops.top} visits={st.shops.visits} places={st.shops.places} /></div>
          {quip("shops")}
        </>
      );
      break;

    case "cashout": {
      const c = st.cashOut;
      ghost = "₦";
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>You cashed out</p>
          <p className={`${s.huge} ${s.in}`} style={{ ...I(1), fontSize: hugeFit(`₦${fmtNum(c.naira)}`) }}>₦<Count to={c.naira} /></p>
          <p className={`${s.sub} ${s.in}`} style={I(2)}>Straight to your bank account{c.count > 1 ? `, in ${fmtNum(c.count)} cash outs` : ""}.</p>
          {c.g > 0 && (
            <div className={s.chips}>
              <span className={`${s.chip} ${s.chipFill} ${s.in}`} style={I(3)}><b><Count to={c.g} /></b> G$ turned into naira</span>
            </div>
          )}
          <div className={s.art}><BankArt naira={c.naira} count={c.count} /></div>
        </>
      );
      break;
    }

    case "moments":
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>Things {you} might have forgotten</p>
          <Title as="h2" style={I(1)}>{own ? "You actually did this." : "They actually did this."}</Title>
          <ol className={s.timeline}>
            {momentsFor(st).map((m, i) => (
              <li key={i} className={`${s.moment} ${s.in}`} style={I(2 + i)}>
                {m.at && <span className={s.momentWhen}>{fmtDay(m.at)}</span>}
                <span className={s.momentBig}>{m.big}</span>
                <span className={s.momentText}>{m.text}</span>
              </li>
            ))}
          </ol>
        </>
      );
      break;

    case "squad":
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? "Your" : "Their"} crew and habits</p>
          <Title as="h2" style={I(1)}>{st.friends > 0 ? "Not a solo mission." : "Showing up, again and again."}</Title>
          <div className={s.rows}>
            {st.friends > 0 && <div className={`${s.row} ${s.in}`} style={I(2)}>Friends brought in <b><Count to={st.friends} /></b></div>}
            {st.badges > 0 && <div className={`${s.row} ${s.in}`} style={I(3)}>Badges earned <b><Count to={st.badges} /></b></div>}
            {st.bestStreak >= 2 && <div className={`${s.row} ${s.in}`} style={I(4)}>Best daily streak <b><Count to={st.bestStreak} /> days</b></div>}
          </div>
          <div className={s.art}>
            {st.badgeIds?.length ? (
              <div className={s.medals}>
                {st.badgeIds.slice(-6).map((b, i) => (
                  <span key={b} className={`${s.medal} ${s.pop}`} style={I(4 + i)}><img src={badgeArtOrTier(b)} alt="" /></span>
                ))}
              </div>
            ) : (
              <img src="/streak-flame.svg" alt="" className={s.pop}
                style={{ ...I(5), position: "absolute", left: "50%", top: "50%", translate: "-50% -50%", height: "60%", objectFit: "contain" }} />
            )}
          </div>
          {quip("squad")}
        </>
      );
      break;

    case "rank": {
      const r = st.rank!;
      ghost = `${r.topPercent}%`;
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>Out of {fmtNum(r.of)} people who found a drop this year</p>
          <p className={`${s.huge} ${s.in}`} style={{ ...I(1), color: "var(--acc)" }}>
            <small style={{ marginLeft: 0, marginRight: "0.12em" }}>Top</small><Count to={r.topPercent} />%
          </p>
          <p className={`${s.sub} ${s.in}`} style={I(2)}>{own ? "You" : "They"} finished number {fmtNum(r.position)} for drops found.</p>
          <div className={s.art}><PodiumArt topPercent={r.topPercent} /></div>
        </>
      );
      break;
    }

    case "persona":
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>Put it all together and {own ? "you are" : `${name} is`}</p>
          <h2 className={`${s.persona} ${s.in}`} style={I(1)}>{words.persona}</h2>
          <p className={`${s.sub} ${s.in}`} style={I(2)}>{words.personaLine}</p>
          <div className={s.art}>
            <div className={s.pop} style={{ ...I(3), position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
              <div style={{ position: "relative", width: "min(100%, calc(var(--u) * 66))", aspectRatio: "1" }}>
                <svg viewBox="0 0 100 100" style={{ position: "absolute", inset: 0 }} aria-hidden>
                  <path fill="var(--ink)" d={Array.from({ length: 32 }, (_, i) => {
                    const a = (i / 32) * Math.PI * 2, rr = i % 2 ? 44 : 50;
                    return `${i ? "L" : "M"}${(50 + rr * Math.cos(a)).toFixed(2)} ${(50 + rr * Math.sin(a)).toFixed(2)}`;
                  }).join(" ") + "Z"} />
                </svg>
                <div style={{ position: "absolute", inset: "15%", borderRadius: "50%", background: "var(--acc)", overflow: "hidden" }}><FitAvatar address={address} /></div>
              </div>
            </div>
          </div>
        </>
      );
      break;

    case "goals":
      body = (
        <>
          <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? "Your" : `${name}'s`} list for {st.year + 1}</p>
          <Title as="h2" style={I(1)}>Three things to try next year.</Title>
          <ul className={s.goals}>
            {words.goals.map((g, i) => (
              <li key={i} className={`${s.goal} ${s.in}`} style={I(2 + i)}><span className={s.tick} aria-hidden />{g}</li>
            ))}
          </ul>
          <div className={s.art}>
            <img src="/treasure-chest-lg.png" alt="" className={s.pop}
              style={{ ...I(6), position: "absolute", right: "8%", bottom: 0, height: "min(100%, calc(var(--u) * 40))" }} />
          </div>
        </>
      );
      break;

    case "share":
      body = <Summary st={st} words={words} address={address} own={own} name={name} share={share} />;
      break;

    case "chest":
      body = <ChestTap st={st} own={own} onAnswered={onAnswered} />;
      break;

    case "hourguess":
      body = <HourGuess st={st} own={own} onAnswered={onAnswered} />;
      break;

    case "fans":
      body = <Fans st={st} own={own} />;
      break;

    case "rate":
      body = <Rate year={st.year} address={address} share={share} />;
      break;
  }

  return (
    <div className={s.slide}>
      <Motif kind={theme.motif} seed={seed} />
      {ghost && <span className={s.ghost} aria-hidden>{ghost}</span>}
      {body}
    </div>
  );
}

/** "Guess first": three answers, one right. Tapping shows it, then the story moves on. */
function Guess({ st, seed, own, onAnswered }: { st: WrappedStats; seed: number; own: boolean; onAnswered: () => void }) {
  const opts = guessOptions(st.found.count, seed);
  const [picked, setPicked] = useState<number | null>(null);
  const done = picked !== null;
  const right = picked === st.found.count;
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(onAnswered, 1500);
    return () => clearTimeout(t);
  }, [done, onAnswered]);
  return (
    <>
      <p className={`${s.kicker} ${s.in}`} style={I(0)}>Quick question</p>
      <Title as="h2" style={I(1)}>How many drops do you think {own ? "you" : "they"} found this year?</Title>
      <div className={s.options} {...stop}>
        {opts.map((n, i) => {
          const cls = !done ? "" : n === st.found.count ? s.optionRight : n === picked ? `${s.optionWrong} ${s.shake}` : s.optionWrong;
          return (
            <button key={n} type="button" className={`${s.option} ${s.in} ${cls}`} style={I(2 + i)} disabled={done} onClick={() => setPicked(n)}>
              {fmtNum(n)}
            </button>
          );
        })}
      </div>
      <p className={`${s.quipBox} ${s.in}`} style={{ ...I(6), visibility: done ? "visible" : "hidden" }} aria-live="polite">
        {right ? "Spot on. You know yourself." : "Not quite. Let's look at the real number."}
      </p>
    </>
  );
}

/** The last card: everything in one poster, plus the share buttons. */
function Summary({ st, words, address, own, name, share }: { st: WrappedStats; words: WrappedWords; address: string; own: boolean; name: string; share: ShareActions }) {
  const stats = summaryStats(st).slice(0, 8);
  return (
    <>
      <p className={`${s.kicker} ${s.in}`} style={I(0)}>GoodDrops Wrapped {st.year}</p>
      <Title as="h2" style={{ ...I(1), fontSize: "max(24px, calc(var(--u) * 8.4))" }}>{own ? "That was your year." : `That was ${name}'s year.`}</Title>
      <div className={`${s.poster} ${s.in}`} style={I(2)}>
        <div className={s.posterHead}>
          <div style={{ width: 48, height: 48, flexShrink: 0, borderRadius: "50%", border: "3px solid #C6F432", background: "#C6F432", overflow: "hidden" }}><FitAvatar address={address} /></div>
          <div>
            <div className={s.posterPersona}>{words.persona}</div>
            <div className={s.posterName}>{name}</div>
          </div>
        </div>
        <div className={s.posterGrid}>
          {stats.map((x) => (
            <div key={x.label} className={s.posterStat}><b>{x.value}</b><span>{x.label}</span></div>
          ))}
        </div>
        <div className={s.posterFoot}><span>gooddrops.xyz/wrapped</span><span>{st.year}</span></div>
      </div>
      <div className={s.actions} {...stop}>
        {own ? (
          <>
            <button type="button" className={`${s.btn} ${s.btnMain}`} onClick={share.onShare}>
              <ShareIcon /> Share my Wrapped
            </button>
            <button type="button" className={s.btn} onClick={share.onSave}>Save image</button>
            <button type="button" className={s.btn} onClick={share.onCopy}>Copy link</button>
          </>
        ) : (
          <>
            <Link href="/wrapped" className={`${s.btn} ${s.btnMain}`}>See your own Wrapped</Link>
            <button type="button" className={s.btn} onClick={share.onCopy}>Copy link</button>
            <button type="button" className={s.btn} onClick={share.onReplay}>Watch again</button>
          </>
        )}
        {own && (
          <div className={s.btnRow}>
            <button type="button" className={s.textBtn} onClick={share.onReplay}>Watch again</button>
            {share.onRate && <button type="button" className={s.textBtn} onClick={share.onRate}><StarIcon filled size={15} /> Rate your Wrapped</button>}
          </div>
        )}
        <p className={s.note} role="status" aria-live="polite">{share.note}</p>
      </div>
    </>
  );
}

export function ShareIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
    </svg>
  );
}

/** The person's avatar, drawn at whatever size its box ends up. */
function FitAvatar({ address }: { address: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  const profile = useProfile(address);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize(Math.floor(Math.min(el.clientWidth, el.clientHeight))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Wait for the real look and its pictures, then fade it in. Drawing straight
  // away flashed a stand-in face and then a half-built one.
  useEffect(() => {
    if (!size || profile === undefined) return;
    const kit = parseKitId(profile?.avatar);
    if (!kit) { setReady(true); return; }
    let live = true;
    Promise.all(kitLayers(kit, size).map((src) => new Promise<void>((done) => {
      const img = new Image();
      img.onload = img.onerror = () => done();
      img.src = src;
    }))).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [size, profile]);
  return (
    <div ref={ref} style={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}>
      {!ready && <span className={s.faceWait} aria-hidden />}
      {size > 0 && ready && (
        <Avatar address={address} preset={profile?.avatar} size={size} ringColor="transparent" className={s.avatarIn} />
      )}
    </div>
  );
}

// ── Cards you play ───────────────────────────────────────────────────────────

/** Their biggest single find, hidden in a chest until they tap it open. */
function ChestTap({ st, own, onAnswered }: { st: WrappedStats; own: boolean; onAnswered: () => void }) {
  const b = st.found.biggest!;
  const [open, setOpen] = useState(false);
  const share = st.found.g > 0 ? Math.round((b.g / st.found.g) * 100) : 0;
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(onAnswered, 3600);
    return () => clearTimeout(t);
  }, [open, onAnswered]);
  return (
    <>
      <p className={`${s.kicker} ${s.in}`} style={I(0)}>{open ? `${own ? "Your" : "Their"} biggest single find` : "One find stood out"}</p>
      {open ? (
        <>
          <p className={`${s.big} ${s.pop}`}><Count to={b.g} /> <small style={{ fontSize: "0.45em" }}>G$</small></p>
          <p className={`${s.sub} ${s.in}`} style={I(1)}>{fmtWeekday(b.at)}, {fmtDay(b.at)}{b.city ? ` in ${b.city}` : ""}.</p>
        </>
      ) : (
        <Title as="h2" style={I(1)}>Tap the chest to open it.</Title>
      )}
      <div className={s.art}>
        <button type="button" {...stop} onClick={() => setOpen(true)} disabled={open}
          className={`${s.chestBtn} ${open ? s.chestOpen : ""}`} aria-label="Open the chest">
          <span className={s.chestGlow} aria-hidden />
          {!open && <span className={s.chestRing} aria-hidden />}
          <img src="/treasure-chest-lg.png" alt="" className={s.chestImg} draggable={false} />
          {open && Array.from({ length: 16 }, (_, i) => (
            <img key={i} src="/gdollartoken-logo.svg" alt="" aria-hidden className={s.coin} draggable={false}
              style={{ ["--a" as string]: `${(i / 16) * 360 + (i % 2) * 9}deg`, ["--d" as string]: `${34 + (i % 3) * 9}`, ["--i" as string]: i % 5 }} />
          ))}
        </button>
        {!open && <span className={`${s.tapHint} ${s.in}`} style={I(3)}>Tap</span>}
      </div>
      <p className={`${s.quipBox} ${s.in}`} style={{ ...I(2), visibility: open ? "visible" : "hidden" }} aria-live="polite">
        {share >= 5 ? `That one find was ${share}% of everything ${own ? "you" : "they"} found this year.` : "Some days the map just loves you."}
      </p>
    </>
  );
}

const BAND_COPY: Record<HourBand, { label: string; hours: string }> = {
  morning: { label: "Morning", hours: "5 am to noon" },
  afternoon: { label: "Afternoon", hours: "noon to 5 pm" },
  evening: { label: "Evening", hours: "5 pm to 10 pm" },
  night: { label: "Night", hours: "10 pm to 5 am" },
};

/** "When do you hunt most?": four parts of the day, one right. */
function HourGuess({ st, own, onAnswered }: { st: WrappedStats; own: boolean; onAnswered: () => void }) {
  const right = hourBand(st.rhythm.topHour!);
  const [picked, setPicked] = useState<HourBand | null>(null);
  const done = picked !== null;
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(onAnswered, 1700);
    return () => clearTimeout(t);
  }, [done, onAnswered]);
  return (
    <>
      <p className={`${s.kicker} ${s.in}`} style={I(0)}>Another one</p>
      <Title as="h2" style={I(1)}>When {own ? "do you" : "do they"} hunt the most?</Title>
      <div className={s.tiles} {...stop}>
        {HOUR_BANDS.map((b, i) => {
          const cls = !done ? "" : b === right ? s.tileRight : b === picked ? `${s.tileWrong} ${s.shake}` : s.tileDim;
          return (
            <button key={b} type="button" className={`${s.tile} ${s.pop} ${cls}`} style={I(2 + i)} disabled={done} onClick={() => setPicked(b)}>
              <BandIcon band={b} />
              <span className={s.tileLabel}>{BAND_COPY[b].label}</span>
              <span className={s.tileSub}>{BAND_COPY[b].hours}</span>
            </button>
          );
        })}
      </div>
      <p className={`${s.quipBox} ${s.in}`} style={{ ...I(6), marginTop: "auto", visibility: done ? "visible" : "hidden" }} aria-live="polite">
        {picked === right ? "Spot on. You know your rhythm." : `Not quite. ${BAND_COPY[right].label} is when it happens.`}
      </p>
    </>
  );
}

/** A huge number that shrinks with its length so long amounts (₦1,947,336) stay on the card. */
function hugeFit(text: string): string {
  // Rough glyph widths in em at this weight and tracking: digits, commas, everything else (₦).
  const em = [...text].reduce((w, ch) => w + (/\d/.test(ch) ? 0.52 : ch === "," || ch === "." ? 0.26 : 0.78), 0);
  const u = Math.min(30, 80 / em);
  return `max(40px, calc(var(--u) * ${u.toFixed(2)}))`;
}

function BandIcon({ band }: { band: HourBand }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 3.2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 48 48" className={s.tileIcon} aria-hidden>
      {band === "morning" && (<><path {...p} d="M6 34h36" /><path {...p} d="M14 34a10 10 0 0 1 20 0" /><path {...p} d="M24 12v5M11 19l3.5 3.5M37 19l-3.5 3.5" /><path {...p} d="M18 41h12" /></>)}
      {band === "afternoon" && (<><circle {...p} cx="24" cy="24" r="8" /><path {...p} d="M24 6v5M24 37v5M6 24h5M37 24h5M11.3 11.3l3.5 3.5M33.2 33.2l3.5 3.5M11.3 36.7l3.5-3.5M33.2 14.8l3.5-3.5" /></>)}
      {band === "evening" && (<><path {...p} d="M6 30h36" /><path {...p} d="M14 30a10 10 0 0 1 20 0" /><path {...p} d="M24 37v6M20 40l4 4 4-4" /></>)}
      {band === "night" && (<><path {...p} d="M30 8a15 15 0 1 0 10 25A13 13 0 0 1 30 8z" /><circle cx="14" cy="12" r="1.8" fill="currentColor" /><circle cx="9" cy="22" r="1.4" fill="currentColor" /></>)}
    </svg>
  );
}

/** Your people: who found their drops most, and the hider they found most from. */
function Fans({ st, own }: { st: WrappedStats; own: boolean }) {
  const fans = st.hid.topFinders ?? [];
  const th = st.found.topHider && st.found.topHider.count >= 3 ? st.found.topHider : null;
  // Podium order: second, first, third.
  const podium = [fans[1], fans[0], fans[2]].map((p, i) => ({ p, place: [2, 1, 3][i] })).filter((x) => x.p);
  const at = (n: string | null) => (n ? `@${n}` : "A hunter");
  const hider = th && (
    <div className={`${s.hiderCard} ${s.in}`} style={I(7)}>
      <div className={s.hiderFace}><FitAvatar address={th.wallet} /></div>
      <p>
        {own ? "You" : "They"} found <b>{fmtNum(th.count)}</b> of {at(th.name)}&apos;s drops.
        <span> {own ? "Your" : "Their"} favourite hider.</span>
      </p>
    </div>
  );
  return (
    <>
      <p className={`${s.kicker} ${s.in}`} style={I(0)}>{own ? "Your" : "Their"} people</p>
      <Title as="h2" style={I(1)}>{fans.length ? `${own ? "Your" : "Their"} biggest fans.` : `${own ? "Your" : "Their"} favourite hider.`}</Title>
      {fans.length > 0 && <p className={`${s.sub} ${s.in}`} style={I(2)}>The people who found {own ? "your" : "their"} drops the most. Tap them.</p>}
      {fans.length > 0 && (
        <div className={s.fanStage}>
          <div className={s.fanRow} {...stop}>
            {podium.map(({ p, place }, i) => <FanFace key={p.root} wallet={p.wallet} place={place} name={at(p.name)} line={`${fmtNum(p.count)} ${plural(p.count, "find")}`} delay={3 + i} />)}
          </div>
        </div>
      )}
      {hider && (fans.length ? hider : <div className={s.fanStage}>{hider}</div>)}
    </>
  );
}

function FanFace({ wallet, place, name, line, delay }: { wallet: string; place: number; name: string; line: string; delay: number }) {
  const [taps, setTaps] = useState(0);
  return (
    <button type="button" className={`${s.fan} ${place === 1 ? s.fanFirst : ""} ${s.pop}`} style={I(delay)}
      onClick={() => setTaps((n) => n + 1)} aria-label={`${name}, ${line}`}>
      <span key={taps} className={`${s.fanFace} ${taps ? s.fanJump : ""}`}>
        <FitAvatar address={wallet} />
        <span className={s.fanPlace}>{place}</span>
      </span>
      {taps > 0 && <span key={`h${taps}`} className={s.fanHi} aria-hidden>+{taps}</span>}
      <span className={s.fanName}>{name}</span>
      <span className={s.fanLine}>{line}</span>
    </button>
  );
}

const RATE_WORDS = ["", "Not for me", "It was okay", "Good", "Really good", "Loved it"];

/** One last card on your own Wrapped: stars and a few optional words. */
function Rate({ year, address, share }: { year: number; address: string; share: ShareActions }) {
  const [stars, setStars] = useState(0);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  async function send() {
    if (!stars || state === "sending") return;
    setState("sending");
    try {
      const r = await fetch("/api/wrapped/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address, rating: stars, text }),
      });
      setState(r.ok ? "sent" : "error");
    } catch { setState("error"); }
  }
  if (state === "sent") {
    return (
      <>
        <p className={`${s.kicker} ${s.in}`} style={I(0)}>Got it</p>
        <Title as="h2" style={I(1)}>Thank you. See you in {year + 1}.</Title>
        <p className={`${s.sub} ${s.in}`} style={I(2)}>We read every one of these.</p>
        <div className={s.art}><div className={`${s.rateBurst} ${s.pop}`} style={I(3)}><StarIcon filled size={120} /></div></div>
        <div className={s.actions} {...stop}>
          <button type="button" className={`${s.btn} ${s.btnMain}`} onClick={share.onBack}>Back to my summary</button>
          <button type="button" className={s.btn} style={{ gridColumn: "1 / -1" }} onClick={share.onClose}>Back to the map</button>
        </div>
      </>
    );
  }
  return (
    <>
      <p className={`${s.kicker} ${s.in}`} style={I(0)}>One last thing</p>
      <Title as="h2" style={I(1)}>How was your Wrapped?</Title>
      <div className={s.stars} {...stop} role="radiogroup" aria-label="Your rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
            className={`${s.star} ${s.pop} ${n <= stars ? s.starOn : ""}`} style={I(2 + n * 0.5)} onClick={() => setStars(n)}>
            <StarIcon filled={n <= stars} size={44} />
          </button>
        ))}
      </div>
      <p className={s.starWord} aria-live="polite">{RATE_WORDS[stars] || "Tap a star"}</p>
      <div className={`${s.rateBox} ${s.in}`} style={I(5)} {...stop}>
        <label htmlFor="wrapped-feedback" className={s.rateLabel}>Anything we should add next year? <span>Optional</span></label>
        <textarea id="wrapped-feedback" className={s.rateText} rows={3} maxLength={400} value={text}
          onChange={(e) => setText(e.target.value)} placeholder="Tell us what you loved or what was missing" />
      </div>
      <div className={s.actions} {...stop}>
        <button type="button" className={`${s.btn} ${s.btnMain}`} disabled={!stars || state === "sending"} onClick={send}>
          {state === "sending" ? "Sending..." : "Send"}
        </button>
        <p className={s.note} role="status" aria-live="polite">{state === "error" ? "Couldn't send that. Try again." : ""}</p>
      </div>
    </>
  );
}

function StarIcon({ filled, size }: { filled?: boolean; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden style={{ display: "block" }}>
      <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"
        fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}
