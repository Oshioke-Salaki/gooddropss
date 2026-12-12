// "Before you go": everything that decides whether a trip to a drop ends in a
// claim, worked out before anyone sets off (player feedback: show the end
// time, the claim distance, the reward and who can claim BEFORE travelling).
//
// Pure: the drop sheet passes in what it knows; this returns the rows to show,
// in order, each with a state and, where there's something to do, an action.
import type { IdentityStatus } from "@/lib/identity";
import { verificationCopy, verificationDate } from "@/lib/verificationCopy";

export type RowState =
  | "ok"       // done, nothing to do
  | "todo"     // something to do (verify, get closer)
  | "urgent"   // fine for now, but hurry
  | "blocked"  // can't be fixed from here
  | "loading"  // still finding out
  | "info";    // something to know at the spot

export type RowAction = "verify" | "signin" | "locate" | "retry";

export interface ReadinessRow {
  key: "time" | "distance" | "who" | "riddle" | "task" | "event" | "private";
  state: RowState;
  title: string;
  detail: string;
  action?: RowAction;
  actionLabel?: string;
}

export interface ReadinessInput {
  nowSec: number;
  expirySec: number;
  distanceM: number | null;
  radiusM: number;
  /** No fix yet, but one is on its way. */
  locating?: boolean;
  /** The browser refused location: it can't be asked again from here. */
  locationDenied?: boolean;
  signedIn: boolean;
  /** null while the verification read is in flight; "failed" if it failed. */
  identity: IdentityStatus | null | "failed";
  isSelf: boolean;
  isPrivate: boolean;
  hasRiddle: boolean;
  isTask: boolean;
  taskText?: string | null;
  eventTitle?: string | null;
  /** For "today at 6:40 pm"; injectable so tests don't depend on the machine's zone. */
  timeZone?: string;
}

const HOUR = 3600;

/** "today at 6:40 pm", "tomorrow at 9:00 am" or "Mon 15 Dec at 9:00 am". */
export function endsAt(expirySec: number, nowSec: number, timeZone?: string): string {
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...o });
  const day = (s: number) => fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).format(s * 1000);
  const time = fmt({ hour: "numeric", minute: "2-digit", hour12: true }).format(expirySec * 1000).replace(/\s?([ap])m$/i, " $1m").toLowerCase();
  if (day(expirySec) === day(nowSec)) return `today at ${time}`;
  if (day(expirySec) === day(nowSec + 86_400)) return `tomorrow at ${time}`;
  return `${fmt({ weekday: "short", day: "numeric", month: "short" }).format(expirySec * 1000)} at ${time}`;
}

/** "2h 13m", "45m", "3 days". */
export function leftFor(seconds: number): string {
  if (seconds <= 0) return "ended";
  const d = Math.floor(seconds / 86_400), h = Math.floor((seconds % 86_400) / HOUR), m = Math.floor((seconds % HOUR) / 60);
  if (d >= 2) return `${d} days`;
  if (d === 1) return h ? `1 day ${h}h` : "1 day";
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${Math.max(1, m)}m`;
}

/** "12 m", "850 m", "1.2 km", "14 km". */
export function distanceLabel(m: number): string {
  if (m < 1000) return `${Math.max(1, Math.round(m))} m`;
  return m < 10_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`;
}

export function dropReadiness(i: ReadinessInput): ReadinessRow[] {
  const rows: ReadinessRow[] = [];
  const left = i.expirySec - i.nowSec;

  // ── When it ends ──────────────────────────────────────────────────────────
  rows.push({
    key: "time",
    state: left < HOUR ? "urgent" : "ok",
    title: `Ends ${endsAt(i.expirySec, i.nowSec, i.timeZone)}`,
    detail: left < HOUR ? `Only ${leftFor(left)} left. Hurry.` : `${leftFor(left)} left`,
  });

  // ── How close you need to be ──────────────────────────────────────────────
  if (!i.isSelf) {
    const within = `Claim within ${i.radiusM} m`;
    if (i.distanceM === null && i.locationDenied) {
      rows.push({ key: "distance", state: "todo", title: within, detail: "Location is blocked. Allow it for this site in your browser settings to see how far it is." });
    } else if (i.distanceM === null && i.locating) {
      rows.push({ key: "distance", state: "loading", title: within, detail: "Finding where you are…" });
    } else if (i.distanceM === null) {
      rows.push({ key: "distance", state: "todo", title: within, detail: "Turn on location to see how far it is.", action: "locate", actionLabel: "Turn on" });
    } else if (i.distanceM <= i.radiusM) {
      rows.push({ key: "distance", state: "ok", title: "You're close enough", detail: `${distanceLabel(i.distanceM)} away. You can claim from here.` });
    } else {
      rows.push({ key: "distance", state: "todo", title: within, detail: `You're ${distanceLabel(i.distanceM)} away.` });
    }
  }

  // ── Who can claim, checked against you ───────────────────────────────────
  if (i.isSelf) {
    rows.push({ key: "who", state: "blocked", title: "You hid this one", detail: "Your own drops are for other people to find." });
  } else if (!i.signedIn) {
    rows.push({ key: "who", state: "todo", title: "Verified hunters can claim", detail: "Sign in to check you're all set.", action: "signin", actionLabel: "Sign in" });
  } else if (i.identity === null) {
    rows.push({ key: "who", state: "loading", title: "Verified hunters can claim", detail: "Checking your verification…" });
  } else if (i.identity === "failed") {
    rows.push({ key: "who", state: "todo", title: "Verified hunters can claim", detail: "Couldn't check your verification just now.", action: "retry", actionLabel: "Retry" });
  } else {
    const c = verificationCopy(i.identity);
    const s = i.identity;
    if (s.state === "verified") {
      rows.push(s.isProbation
        ? { key: "who", state: "urgent", title: "You can claim this", detail: `Your verification ends ${s.verifiedUntil ? verificationDate(s.verifiedUntil) : "soon"}. Verify again to keep it for 6 months.`, action: "verify", actionLabel: "Verify again" }
        : { key: "who", state: "ok", title: "You can claim this", detail: `Verified hunters only, and you're verified${s.verifiedUntil ? ` until ${verificationDate(s.verifiedUntil)}` : ""}.` });
    } else if (s.state === "blacklisted") {
      rows.push({ key: "who", state: "blocked", title: c.title, detail: c.body });
    } else {
      rows.push({ key: "who", state: "todo", title: c.title, detail: c.body, action: "verify", actionLabel: c.cta ?? "Verify" });
    }
  }

  // ── Anything to do at the spot ────────────────────────────────────────────
  if (i.isSelf) return rows;
  if (i.isPrivate) {
    rows.push({ key: "private", state: "info", title: "Private drop", detail: "Only people with the link can see it." });
  }
  if (i.hasRiddle) {
    rows.push({ key: "riddle", state: "info", title: "Answer a riddle to claim", detail: "The first right answer gets 10 minutes to claim it." });
  }
  if (i.isTask) {
    rows.push({ key: "task", state: "info", title: i.taskText ? `Shop reward: ${i.taskText}` : "Shop reward", detail: "Do the task at the shop, then show the code that appears here." });
  }
  if (i.eventTitle !== undefined) {
    rows.push({ key: "event", state: "info", title: i.eventTitle ? `Part of ${i.eventTitle}` : "Event drop", detail: "Event drops can have their own limits per person." });
  }
  return rows;
}

/** Can they claim once they're there? (Everything but distance and "at the spot" rows is ok.) */
export function readyToGo(rows: ReadinessRow[]): boolean {
  return rows.every((r) => r.key === "distance" || r.state === "ok" || r.state === "urgent" || r.state === "info");
}
