// Which Wrapped slides a person gets, and the small formatters they share.
// Pure: the story (components/wrapped) and the share images both use it.

import type { WrappedStats } from "@/lib/wrapped/stats";

export type SlideId =
  | "intro" | "first" | "firsthide" | "guess" | "found" | "chest" | "travel" | "hourguess" | "rhythm"
  | "hid" | "fans" | "shops" | "cashout" | "moments" | "squad" | "rank" | "persona" | "goals" | "share" | "rate";

/** Each card's colours: ground, ink and accent. Shared by the story and the share images. */
export const COLORS: Record<SlideId, { bg: string; ink: string; acc: string }> = {
  intro:     { bg: "#2727E2", ink: "#FFFFFF", acc: "#C6F432" },
  first:     { bg: "#FF9A1F", ink: "#160F3A", acc: "#2727E2" },
  firsthide: { bg: "#FFE14D", ink: "#160F3A", acc: "#FF4FA3" },
  guess:     { bg: "#7B5CFF", ink: "#FFFFFF", acc: "#C6F432" },
  found:     { bg: "#C6F432", ink: "#160F3A", acc: "#2727E2" },
  chest:     { bg: "#2727E2", ink: "#FFFFFF", acc: "#FFE14D" },
  travel:    { bg: "#0E0B3D", ink: "#FFFFFF", acc: "#5CF2B4" },
  hourguess: { bg: "#FFE14D", ink: "#160F3A", acc: "#7B5CFF" },
  rhythm:    { bg: "#FF4FA3", ink: "#160F3A", acc: "#FFE14D" },
  hid:       { bg: "#5CF2B4", ink: "#0E0B3D", acc: "#2727E2" },
  fans:      { bg: "#7B5CFF", ink: "#FFFFFF", acc: "#C6F432" },
  shops:     { bg: "#FF6B4A", ink: "#160F3A", acc: "#FFE14D" },
  cashout:   { bg: "#0B5D3B", ink: "#FFFFFF", acc: "#C6F432" },
  moments:   { bg: "#FFFFFF", ink: "#2727E2", acc: "#FF4FA3" },
  squad:     { bg: "#2727E2", ink: "#FFFFFF", acc: "#FF9A1F" },
  rank:      { bg: "#160F3A", ink: "#FFFFFF", acc: "#C6F432" },
  persona:   { bg: "#FF9A1F", ink: "#160F3A", acc: "#FFFFFF" },
  goals:     { bg: "#F1EEFF", ink: "#2727E2", acc: "#FF4FA3" },
  share:     { bg: "#2727E2", ink: "#FFFFFF", acc: "#C6F432" },
  rate:      { bg: "#160F3A", ink: "#FFFFFF", acc: "#C6F432" },
};

export function isSlideId(x: unknown): x is SlideId {
  return typeof x === "string" && x in COLORS;
}

/** Slides that wait for the person instead of moving on by themselves. */
export const WAITS: ReadonlySet<SlideId> = new Set(["guess", "chest", "hourguess", "share", "rate"]);

/** Slides where a tap is an answer, so a tap never skips them. */
export const PLAYS: ReadonlySet<SlideId> = new Set(["guess", "chest", "hourguess", "rate"]);

/** The rank is shown when it's something to be proud of: the top half. */
export const proudRank = (s: WrappedStats) => !!s.rank && s.found.count > 0 && s.rank.topPercent <= 50;

/** The tap-to-open chest: their biggest single find, once there are a few to compare. */
export const hasChest = (s: WrappedStats) => s.found.count >= 2 && !!s.found.biggest && s.found.biggest.g >= 1;

/** Naira they cashed out to their bank this year. Private: their own Wrapped only, never on a share image. */
export const hasCashOut = (s: WrappedStats) => (s.cashOut?.naira ?? 0) >= 1;

/** "Your people": who found their drops most, and the hider they found most from. */
export const hasFans = (s: WrappedStats) => (s.hid.topFinders?.length ?? 0) > 0 || (s.found.topHider?.count ?? 0) >= 3;

export type HourBand = "morning" | "afternoon" | "evening" | "night";
export const HOUR_BANDS: HourBand[] = ["morning", "afternoon", "evening", "night"];

/** Nigeria-time hour to a part of the day: 5-11 morning, 12-16 afternoon, 17-21 evening, else night. */
export function hourBand(h: number): HourBand {
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 22) return "evening";
  return "night";
}

/** The slides with something real to show, in story order. Empty ones are skipped. */
export function slidesFor(s: WrappedStats): SlideId[] {
  const out: SlideId[] = ["intro"];
  if (s.found.first) out.push("first");
  if (s.firstHide) out.push("firsthide");
  if (s.found.count >= 3) out.push("guess");
  if (s.found.count > 0) out.push("found");
  if (hasChest(s)) out.push("chest");
  if (s.found.count >= 2 && s.travel.km >= 0.1) out.push("travel");
  if (s.found.count >= 5 && s.rhythm.topHour !== null) out.push("hourguess");
  if (s.found.count >= 2 && s.rhythm.topHour !== null) out.push("rhythm");
  if (s.hid.count > 0) out.push("hid");
  if (hasFans(s)) out.push("fans");
  if (s.shops.visits > 0) out.push("shops");
  if (hasCashOut(s)) out.push("cashout"); // the story shows it only on your own Wrapped
  if (momentsFor(s).length >= 3) out.push("moments");
  if (s.friends > 0 || s.badges > 0 || s.bestStreak >= 2) out.push("squad");
  if (proudRank(s)) out.push("rank");
  out.push("persona", "goals", "share");
  return out;
}

const TZ = "Africa/Lagos";

/** 1234.5 → "1,235"; 12.25 → "12.3"; 0.5 → "0.5". */
export function fmtNum(n: number): string {
  const digits = Math.abs(n) >= 100 || Number.isInteger(n) ? 0 : 1;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** 42 → "42 seconds", 200 → "3 minutes", 7300 → "2 hours". */
export function fmtDuration(sec: number): string {
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (sec < 90) return unit(Math.max(1, Math.round(sec)), "second");
  if (sec < 5400) return unit(Math.round(sec / 60), "minute");
  if (sec < 172800) return unit(Math.round(sec / 3600), "hour");
  return unit(Math.round(sec / 86400), "day");
}

/** 0 → "12 am", 13 → "1 pm". */
export function fmtHour(h: number): string {
  const x = h % 12 === 0 ? 12 : h % 12;
  return `${x} ${h < 12 ? "am" : "pm"}`;
}

/** Unix seconds → "14 March", Nigeria time. */
export function fmtDay(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: TZ });
}

/** Unix seconds → "4:12 pm", Nigeria time. */
export function fmtTime(unix: number): string {
  return new Date(unix * 1000).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: TZ })
    .replace(/\s?([ap])\.?m\.?/i, (_, x: string) => ` ${x.toLowerCase()}m`);
}

/** Unix seconds → "Sunday 26 July". */
export function fmtWeekday(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-GB", { weekday: "long", timeZone: TZ });
}

export interface Moment { at: number | null; text: string; big: string }

/** Small, true things they may have forgotten, oldest first. Up to five. */
export function momentsFor(s: WrappedStats): Moment[] {
  const out: Moment[] = [];
  const b = s.found.biggest;
  // The chest and "your people" cards already tell these two; don't say them twice.
  if (b && b.g >= 10 && !hasChest(s)) out.push({ at: b.at, big: `${fmtNum(b.g)} G$`, text: "Your biggest single find" });
  const day = s.rhythm.busiestDay;
  if (day && day.finds >= 3) {
    const [y, m, d] = day.date.split("-").map(Number);
    out.push({ at: Date.UTC(y, m - 1, d, 11) / 1000, big: `${day.finds} finds`, text: "In one day. Your busiest ever" });
  }
  if (s.rhythm.fastestSec !== null && s.rhythm.fastestSec <= 600) {
    out.push({ at: null, big: fmtDuration(s.rhythm.fastestSec), text: "From a drop being hidden to you finding it" });
  }
  if (s.hid.quickestFoundSec !== null && s.hid.quickestFoundSec <= 600) {
    out.push({ at: null, big: fmtDuration(s.hid.quickestFoundSec), text: "Before someone found a drop you hid" });
  }
  const th = s.found.topHider;
  if (th && th.count >= 3 && !hasFans(s)) {
    out.push({ at: null, big: `${th.count} drops`, text: th.name ? `Found from @${th.name}. Your favourite hider` : "Found from the same hider. Your favourite" });
  }
  const bh = s.hid.biggest;
  if (bh && bh.g >= 50) out.push({ at: bh.at, big: `${fmtNum(bh.g)} G$`, text: "The biggest drop you hid for someone else" });
  if (s.travel.longestHopKm >= 20) out.push({ at: null, big: `${fmtNum(s.travel.longestHopKm)} km`, text: "Between two finds in a row" });
  const dated = out.filter((m) => m.at !== null).sort((a, b) => a.at! - b.at!);
  return [...dated, ...out.filter((m) => m.at === null)].slice(0, 5);
}

/** Three answers for "how many did you find?": the real one and two near misses, in a fixed shuffle. */
export function guessOptions(n: number, seed: number): number[] {
  const lo = n < 10 ? Math.max(1, n - 2) : Math.round(n * 0.55);
  const hi = n < 10 ? n + 3 : Math.round(n * 1.6);
  const set = [...new Set([lo, n, hi])];
  while (set.length < 3) set.push(set[set.length - 1] + 2);
  const order = [[0, 1, 2], [1, 0, 2], [2, 0, 1], [0, 2, 1], [1, 2, 0], [2, 1, 0]][Math.abs(seed) % 6];
  return order.map((i) => set[i]);
}

/** "2026-03-14" → "14 March". */
export function fmtIsoDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

/** "@ada" or a short wallet. */
export function displayName(s: WrappedStats, address: string): string {
  return s.username ? `@${s.username}` : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export interface Stat { value: string; label: string }

/** The summary card's numbers, best first. Only what they actually did. */
export function summaryStats(s: WrappedStats): Stat[] {
  const out: Stat[] = [];
  if (s.found.count) out.push({ value: fmtNum(s.found.count), label: `${plural(s.found.count, "drop")} found` });
  if (s.found.g >= 1) out.push({ value: `${fmtNum(s.found.g)} G$`, label: "found" });
  if (s.travel.km >= 1) out.push({ value: `${fmtNum(Math.round(s.travel.km))} km`, label: "covered" });
  if (proudRank(s)) out.push({ value: `Top ${s.rank!.topPercent}%`, label: "of all hunters" });
  if (s.hid.count) out.push({ value: fmtNum(s.hid.count), label: `${plural(s.hid.count, "drop")} hidden` });
  if (s.hid.g >= 1) out.push({ value: `${fmtNum(s.hid.g)} G$`, label: "given away" });
  if (s.shops.visits) out.push({ value: fmtNum(s.shops.visits), label: `shop ${plural(s.shops.visits, "visit")}` });
  if (s.friends) out.push({ value: fmtNum(s.friends), label: `${plural(s.friends, "friend")} brought in` });
  if (s.activeDays) out.push({ value: fmtNum(s.activeDays), label: `${plural(s.activeDays, "day")} out` });
  return out;
}

export interface CardShare { kicker: string; big: string; line: string; post: string }

/** What a single card says when it's shared on its own. Null: share the summary instead. */
export function cardShare(id: SlideId, s: WrappedStats, persona: string): CardShare | null {
  const y = s.year;
  switch (id) {
    case "first":
      return s.found.first && { kicker: `My first find of ${y}`, big: fmtDay(s.found.first.at), line: `${fmtTime(s.found.first.at)}${s.found.first.city ? `, ${s.found.first.city}` : ""}`, post: `Where my GoodDrops ${y} started: ${fmtDay(s.found.first.at)}.` };
    case "firsthide":
      return s.firstHide && { kicker: "The first drop I ever hid", big: fmtDay(s.firstHide.at), line: fmtTime(s.firstHide.at), post: `The first drop I ever hid on GoodDrops: ${fmtDay(s.firstHide.at)}, ${fmtTime(s.firstHide.at)}.` };
    case "found":
      return { kicker: `Drops I found in ${y}`, big: fmtNum(s.found.count), line: `${fmtNum(s.found.g)} G$ in total`, post: `I found ${fmtNum(s.found.count)} ${plural(s.found.count, "drop")} on GoodDrops in ${y}.` };
    case "chest": {
      const b = s.found.biggest;
      return b && { kicker: "My biggest single find", big: `${fmtNum(b.g)} G$`, line: `${fmtDay(b.at)}${b.city ? `, ${b.city}` : ""}`, post: `My biggest single find on GoodDrops in ${y}: ${fmtNum(b.g)} G$.` };
    }
    case "travel":
      return { kicker: "I covered at least", big: `${fmtNum(Math.round(s.travel.km))} km`, line: "chasing drops", post: `I covered ${fmtNum(Math.round(s.travel.km))} km hunting drops on GoodDrops in ${y}.` };
    case "rhythm":
      return s.rhythm.topHour !== null ? { kicker: "My hunting hour", big: fmtHour(s.rhythm.topHour), line: s.rhythm.fastestSec !== null ? `Fastest find: ${fmtDuration(s.rhythm.fastestSec)}` : "", post: `My GoodDrops hunting hour is ${fmtHour(s.rhythm.topHour)}.` } : null;
    case "hid":
      return { kicker: `Drops I hid in ${y}`, big: fmtNum(s.hid.count), line: s.hid.foundBy ? `found by ${s.hid.foundBy} ${plural(s.hid.foundBy, "person", "people")}` : "", post: `I hid ${fmtNum(s.hid.count)} ${plural(s.hid.count, "drop")} on GoodDrops in ${y}.` };
    case "shops":
      return { kicker: "I paid with G$ at shops", big: `${fmtNum(s.shops.visits)}×`, line: s.shops.top ?? "", post: `I paid with G$ at shops ${fmtNum(s.shops.visits)} ${plural(s.shops.visits, "time")} this year.` };
    case "moments": {
      const m = momentsFor(s)[0];
      return m ? { kicker: m.text, big: m.big, line: m.at ? fmtDay(m.at) : "", post: `${m.text}: ${m.big}. My GoodDrops ${y}.` } : null;
    }
    case "squad":
      return { kicker: "My crew", big: `${fmtNum(s.friends || s.badges)}`, line: s.friends ? "friends brought in" : "badges earned", post: `My GoodDrops ${y} crew is growing.` };
    case "rank":
      return proudRank(s) && s.rank ? { kicker: `Out of ${fmtNum(s.rank.of)} hunters`, big: `Top ${s.rank.topPercent}%`, line: `number ${fmtNum(s.rank.position)} for drops found`, post: `Top ${s.rank.topPercent}% of GoodDrops hunters in ${y}.` } : null;
    case "persona":
      return { kicker: `My GoodDrops ${y}`, big: persona, line: "", post: `My GoodDrops ${y}: I'm ${persona}.` };
    default:
      return null;
  }
}
