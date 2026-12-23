// What a player did with G$ we sent them. Pure: takes transfers that were
// already read and named, and works out the trail, the sums and a plain verdict.
// The admin page and Claude both read from here, so they can never disagree.

export type Kind =
  | "topup" | "prize" | "found" | "tookback" | "ubi" | "received" | "app_in"   // in
  | "hid" | "shop" | "cashout" | "sent" | "team" | "app_out";                  // out

export interface MoneyEvent {
  /** `${tx}:${logIndex}` */
  id: string;
  tx: string;
  /** Unix seconds. */
  ts: number;
  /** Chain order, for events in the same second. */
  order: number;
  dir: "in" | "out";
  kind: Kind;
  g: number;
  /** The other side, lowercase. */
  who: string;
  /** @username or shop name, when known. */
  name: string | null;
}

export interface PlayerDrop {
  id: string; g: number; createdAt: number; expiry: number;
  status: "live" | "found" | "tookback" | "expired";
  foundAt: number | null;
  finder: string | null;
  finderName: string | null;
  /** Made for one person only. */
  forOne: boolean;
}

/** A drop the player found, and who hid it. */
export interface PlayerFind { from: string; g: number; at: number }

export type Verdict = "using" | "one_finder" | "partly" | "shops" | "holding" | "moved_out" | "early" | "none";

export interface SinceTopUp {
  topUp: MoneyEvent;
  /** Net of drops they took back. */
  hidG: number;
  shopG: number; cashoutG: number; sentG: number; otherOutG: number; returnedG: number;
  /** Everything else that came in after it (finds, prizes, friends). */
  earnedG: number;
  drops: number;
  dropsFound: number;
  finders: number;
  /** Largest share of the found drops taken by one person, 0..1. */
  topFinderShare: number;
  topFinder: string | null;
  topFinderName: string | null;
  /** G$ the player found, since then, in drops hidden by that same person. */
  foundFromTopFinderG: number;
  /** G$ that finders of these drops later sent back to the player. */
  backFromFindersG: number;
  /** What they already had when it arrived. */
  heldBeforeG: number;
  /** How much of the top-up itself is gone or still there, counting their own G$ as spent first. */
  ours: OursLeft;
  /** Drops made for one person only. */
  forOne: number;
  /** hid / top-up, 0..1. */
  hidShare: number;
  verdict: Verdict;
}

export const VERDICTS: Record<Verdict, { label: string; tone: "good" | "warn" | "bad" | "muted"; line: string }> = {
  using:     { label: "Using it",            tone: "good",  line: "They hid most of it, or as much from their own G$." },
  one_finder:{ label: "One person finds them", tone: "warn", line: "They hide drops, but the same person finds most of them." },
  partly:    { label: "Using some of it",    tone: "warn",  line: "They hid some G$ since you sent this, but less than most of it." },
  shops:     { label: "Spent at shops",      tone: "warn",  line: "Most of what you sent was paid at GoodDrops shops, not hidden in drops." },
  holding:   { label: "Sitting on it",       tone: "bad",   line: "They hid little of it, and most of it is still in their wallet." },
  moved_out: { label: "Moved it out",        tone: "bad",   line: "Most of what you sent was cashed out or sent away, not hidden in drops." },
  early:     { label: "Too early to tell",   tone: "muted", line: "You sent this less than a day ago, so give them time." },
  none:      { label: "No G$ from you",       tone: "muted", line: "You haven't sent them G$ in this period." },
};

const DAY = 86_400;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const byTime = (a: MoneyEvent, b: MoneyEvent) => a.ts - b.ts || a.order - b.order;

/** The top-up to judge: the one picked, else the last one we sent. */
export function pickTopUp(events: MoneyEvent[], pickedId?: string | null): MoneyEvent | null {
  if (pickedId) { const e = events.find((x) => x.id === pickedId && x.dir === "in"); if (e) return e; }
  return events.filter((e) => e.kind === "topup").sort(byTime).at(-1) ?? null;
}

export interface OursLeft { shopG: number; movedOutG: number; heldG: number }

/**
 * G$ is all one pot, so give the player the benefit of the doubt: what they hide
 * comes out of our G$ first, and what they spend, cash out or send comes out of
 * their own G$ first (what they had before, plus finds, prizes and daily G$ up
 * to that moment).
 */
export function oursLeft(topUpG: number, heldBeforeG: number, after: MoneyEvent[]): OursLeft {
  let own = Math.max(0, heldBeforeG), ours = topUpG, shopG = 0, movedOutG = 0;
  for (const e of [...after].sort(byTime)) {
    if (e.dir === "in") { own += e.g; continue; }
    if (e.kind === "hid") { const x = Math.min(ours, e.g); ours -= x; own = Math.max(0, own - (e.g - x)); continue; }
    const x = Math.min(ours, Math.max(0, e.g - own));
    own = Math.max(0, own - e.g); ours -= x;
    if (e.kind === "shop") shopG += x; else if (e.kind !== "team") movedOutG += x;
  }
  return { shopG: r2(shopG), movedOutG: r2(movedOutG), heldG: r2(ours) };
}

/** `shopG`, `movedOutG` and `heldG` are about our G$ only (see oursLeft). */
export function verdictFor(
  p: { topUpG: number; hidG: number; shopG: number; movedOutG: number; heldG: number; ageSec: number; found: number; topFinderShare: number },
): Verdict {
  if (p.topUpG <= 0) return "none";
  const hid = p.hidG / p.topUpG;
  if (hid >= 0.7) return p.found >= 4 && p.topFinderShare >= 0.6 ? "one_finder" : "using";
  // Money that left is a fact however soon it happened.
  const left = p.shopG + p.movedOutG;
  if (left >= 0.5 * p.topUpG) return p.shopG >= p.movedOutG ? "shops" : "moved_out";
  if (p.ageSec < DAY) return "early";
  if (hid < 0.3 && p.heldG >= 0.5 * p.topUpG) return "holding";
  return "partly";
}

export function sinceTopUp(
  events: MoneyEvent[], drops: PlayerDrop[], topUp: MoneyEvent, balanceG: number, now: number, finds: PlayerFind[] = [],
): SinceTopUp {
  const after = events.filter((e) => byTime(e, topUp) > 0);
  const sum = (...k: Kind[]) => after.filter((e) => k.includes(e.kind)).reduce((t, e) => t + e.g, 0);
  const hidG = Math.max(0, sum("hid") - sum("tookback"));
  const mine = drops.filter((d) => d.createdAt >= topUp.ts);
  const found = mine.filter((d) => d.status === "found" && d.finder);
  const per = new Map<string, number>();
  for (const d of found) per.set(d.finder!, (per.get(d.finder!) ?? 0) + 1);
  const topFinder = [...per].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const topFinderShare = topFinder ? per.get(topFinder)! / found.length : 0;
  const heldBeforeG = Math.max(0, r2(balanceG - topUp.g - after.reduce((t, e) => t + (e.dir === "in" ? e.g : -e.g), 0)));
  const ours = oursLeft(topUp.g, heldBeforeG, after);
  const shopG = sum("shop"), cashoutG = sum("cashout"), sentG = sum("sent"), otherOutG = sum("app_out"), returnedG = sum("team");
  return {
    topUp, hidG: r2(hidG), shopG: r2(shopG), cashoutG: r2(cashoutG), sentG: r2(sentG), otherOutG: r2(otherOutG), returnedG: r2(returnedG),
    earnedG: r2(sum("prize", "found", "ubi", "received", "app_in", "topup")),
    drops: mine.length, dropsFound: found.length, finders: per.size,
    topFinderShare, topFinder, topFinderName: found.find((d) => d.finder === topFinder)?.finderName ?? null,
    foundFromTopFinderG: r2(finds.filter((f) => f.from === topFinder && f.at >= topUp.ts).reduce((t, f) => t + f.g, 0)),
    backFromFindersG: r2(after.filter((e) => e.kind === "received" && per.has(e.who)).reduce((t, e) => t + e.g, 0)),
    heldBeforeG, ours,
    forOne: mine.filter((d) => d.forOne).length,
    hidShare: topUp.g > 0 ? Math.min(1, hidG / topUp.g) : 0,
    verdict: verdictFor({
      topUpG: topUp.g, hidG, ...ours, ageSec: now - topUp.ts,
      found: found.length, topFinderShare,
    }),
  };
}

/**
 * What Claude sees: amounts, times and kinds. No wallet, username, shop name or
 * drop clue ever goes in; people are "Person A", "Person B". `names` maps those
 * back for showing the answer.
 */
export function askFacts(
  since: SinceTopUp, events: MoneyEvent[], drops: PlayerDrop[], balanceG: number, now: number,
  known: { verified: boolean; earlierTopUpsG: number },
) {
  const letters = new Map<string, string>();
  const names = new Map<string, string>();
  const label = (who: string, name: string | null) => {
    let l = letters.get(who);
    if (!l) {
      const i = letters.size;
      l = `Person ${i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + Math.floor(i / 26) - 1)}${String.fromCharCode(65 + (i % 26))}`}`;
      letters.set(who, l);
      names.set(l, name ? `@${name.replace(/^@/, "")}` : `${who.slice(0, 6)}…${who.slice(-4)}`);
    }
    return l;
  };
  const hrs = (ts: number) => Math.round(((ts - since.topUp.ts) / 3600) * 10) / 10;
  const after = events.filter((e) => byTime(e, since.topUp) > 0).sort(byTime);
  const older = drops.filter((d) => d.createdAt < since.topUp.ts);
  const isPerson = (k: Kind) => k === "sent" || k === "received";
  const facts = {
    topUp: { g: since.topUp.g, hoursAgo: Math.round((now - since.topUp.ts) / 360) / 10, sentByOurTeam: since.topUp.kind === "topup" },
    balanceNowG: r2(balanceG),
    alreadyHadBeforeTopUpG: since.heldBeforeG,
    topUpIfTheirOwnMoneyIsSpentFirst: { paidAtShopsG: since.ours.shopG, movedOutG: since.ours.movedOutG, leftG: since.ours.heldG },
    sinceTopUp: {
      hiddenInDropsG: since.hidG, hiddenShareOfTopUpPercent: Math.round(since.hidShare * 100),
      paidAtShopsG: since.shopG, cashedOutToBankG: since.cashoutG, sentToPeopleG: since.sentG, toUnknownWalletsOrAppsG: since.otherOutG, returnedToTeamG: since.returnedG,
      otherMoneyReceivedG: since.earnedG,
      dropsHidden: since.drops, dropsMadeForOnePersonOnly: since.forOne, dropsFound: since.dropsFound, differentFinders: since.finders,
      mostDropsFoundByOnePersonPercent: Math.round(since.topFinderShare * 100),
      foundByPlayerInDropsHiddenByThatSamePersonG: since.foundFromTopFinderG,
      sentBackByPeopleWhoFoundTheirDropsG: since.backFromFindersG,
    },
    beforeTopUp: {
      earlierTopUpsFromUsG: r2(known.earlierTopUpsG),
      dropsHidden: older.length, hiddenInDropsG: r2(older.filter((d) => d.status !== "tookback").reduce((t, d) => t + d.g, 0)),
    },
    verifiedPerson: known.verified,
    timelineAfterTopUp: after.slice(-60).map((e) => ({
      hoursAfter: hrs(e.ts), what: e.kind, g: e.g, ...(isPerson(e.kind) ? { person: label(e.who, e.name) } : {}),
    })),
    dropsAfterTopUp: drops.filter((d) => d.createdAt >= since.topUp.ts).slice(0, 40).map((d) => ({
      hoursAfter: hrs(d.createdAt), g: d.g, status: d.status,
      ...(d.finder ? { foundBy: label(d.finder, d.finderName), minutesUntilFound: d.foundAt ? Math.round((d.foundAt - d.createdAt) / 60) : null } : {}),
    })),
  };
  return { facts, names };
}

/** Put the real names back into Claude's words. */
export function withNames(text: string, names: Map<string, string>): string {
  return text.replace(/\bPerson ([A-Z]{1,2})\b/g, (m) => names.get(m) ?? m);
}
