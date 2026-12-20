// The words on each Wrapped slide. Claude writes a personal set (lib/wrapped/ai);
// this file holds the shape it must fit, the check every answer goes through,
// and the hand-written set used when Claude isn't available.

import { distanceLike, type PersonaId, type WrappedStats } from "@/lib/wrapped/stats";

export const QUIP_KEYS = ["found", "travel", "rhythm", "hid", "shops", "squad"] as const;
export type QuipKey = (typeof QUIP_KEYS)[number];

export interface WrappedWords {
  /** "The Midnight Sprinter": 2 to 5 words, starts with "The". */
  persona: string;
  /** One line under the persona. */
  personaLine: string;
  /** One short line per slide; empty when the slide isn't shown. */
  quips: Record<QuipKey, string>;
  /** Three goals for next year. */
  goals: string[];
  /** First-person post for X, without the link. */
  shareLine: string;
}

export const PERSONAS: Record<PersonaId, { title: string; line: string }> = {
  hider: { title: "The Generous Hider", line: "You gave the city more treasure than you took." },
  roamer: { title: "The Long-Distance Hunter", line: "No drop was ever too far for you." },
  owl: { title: "The Night Owl", line: "While the city slept, you were out hunting." },
  sprinter: { title: "The Speedster", line: "Drops barely touched the ground before you got there." },
  regular: { title: "The Shop Regular", line: "You turned G$ into real things at real shops." },
  recruiter: { title: "The Recruiter", line: "You didn't just play. You built a crew." },
  collector: { title: "The Collector", line: "Find after find after find. You just kept going." },
  explorer: { title: "The Explorer", line: "Curious, steady and always on the move." },
  rookie: { title: "The Fresh Hunter", line: "Your story is just getting started." },
};

const LIMITS = { persona: 40, personaLine: 120, quip: 120, goal: 90, shareLine: 200 };
// Plain language: hunters are everyday people, not crypto people.
const BANNED = /\b(blockchain|on-?chain|crypto|token|wallet address|gas|transaction|web3|nft|celo)\b/i;
// Numbers the model may not invent: anything with 3+ digits must appear in the stats.
const BIG_NUMBER = /\d[\d,.]{2,}/g;

/** Checks Claude's answer. Returns clean words, or null to use the fallback. */
export function checkWords(raw: unknown, s: WrappedStats): WrappedWords | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? tidy(v) : "").slice(0, max * 2);
  const persona = str(r.persona, LIMITS.persona);
  const personaLine = str(r.personaLine, LIMITS.personaLine);
  const shareLine = str(r.shareLine, LIMITS.shareLine);
  const q = (r.quips && typeof r.quips === "object" ? r.quips : {}) as Record<string, unknown>;
  const quips = Object.fromEntries(QUIP_KEYS.map((k) => [k, str(q[k], LIMITS.quip)])) as Record<QuipKey, string>;
  const goals = Array.isArray(r.goals) ? r.goals.map((x) => str(x, LIMITS.goal)).filter(Boolean).slice(0, 3) : [];

  if (!persona.startsWith("The ") || persona.length > LIMITS.persona) return null;
  if (!personaLine || personaLine.length > LIMITS.personaLine) return null;
  if (goals.length !== 3 || goals.some((x) => x.length > LIMITS.goal)) return null;
  if (!shareLine || shareLine.length > LIMITS.shareLine) return null;
  if (Object.values(quips).some((x) => x.length > LIMITS.quip)) return null;

  const all = [persona, personaLine, shareLine, ...goals, ...Object.values(quips)];
  if (all.some((x) => BANNED.test(x))) return null;
  const known = knownNumbers(s);
  for (const text of all) {
    for (const m of text.match(BIG_NUMBER) ?? []) {
      if (!known.has(m.replace(/[,.]$/, "").replace(/,/g, ""))) return null;
    }
  }
  const p = polishNumbers;
  return {
    persona: p(persona), personaLine: p(personaLine), shareLine: p(shareLine), goals: goals.map(p),
    quips: Object.fromEntries(QUIP_KEYS.map((k) => [k, p(quips[k])])) as Record<QuipKey, string>,
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Reads like a person wrote it: "2026-08-19" becomes "19 August" and 71940 becomes 71,940. Years stay as they are. */
export function polishNumbers(text: string): string {
  return text
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, _y, mo, d) => (MONTHS[+mo - 1] && +d >= 1 && +d <= 31 ? `${+d} ${MONTHS[+mo - 1]}` : m))
    .replace(/(?<![\d.,])\d{4,}(?![\d,])/g, (m) => (m.length === 4 && +m >= 1900 && +m <= 2100 ? m : Number(m).toLocaleString("en-US")));
}

// Straight quotes, no emoji or stray markup, single spaces.
function tidy(v: string): string {
  return v
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[*_#`<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function knownNumbers(s: WrappedStats): Set<string> {
  const n = new Set<string>([String(s.year), String(s.year + 1)]);
  const add = (v: number | null | undefined) => {
    if (v === null || v === undefined) return;
    n.add(String(v)); n.add(String(Math.round(v)));
  };
  add(s.found.count); add(s.found.g); add(s.found.biggest?.g); add(s.travel.km); add(s.travel.longestHopKm);
  add(s.hid.count); add(s.hid.g); add(s.activeDays); add(s.rank?.position); add(s.rank?.of);
  add(s.shops.visits); add(s.friends); add(s.badges); add(s.bestStreak); add(s.rhythm.fastestSec);
  // Every other real number a card can mention.
  add(s.found.legendary); add(s.found.hunters); add(s.found.cities.length); add(s.found.topHider?.count);
  add(s.travel.spots); add(s.rhythm.nightFinds); add(s.rhythm.busiestDay?.finds);
  add(s.hid.found); add(s.hid.foundBy); add(s.hid.riddles); add(s.hid.biggest?.g); add(s.hid.quickestFoundSec);
  for (const p of s.hid.topFinders ?? []) add(p.count);
  add(s.cashOut?.naira); add(s.cashOut?.g); add(s.cashOut?.count); add(s.shops.places);
  add(s.rank?.topPercent); add(s.firstHide?.g);
  const like = distanceLike(s.travel.km);
  if (like) add(like.n);
  return n;
}

/** Hand-written words from the same numbers, for when Claude isn't available. */
export function fallbackWords(s: WrappedStats): WrappedWords {
  const p = PERSONAS[s.persona];
  const quips: Record<QuipKey, string> = {
    found: s.found.legendary > 0
      ? `Including ${s.found.legendary} legendary ${s.found.legendary === 1 ? "drop" : "drops"}. Big hunter energy.`
      : "Every single one of them, earned on foot.",
    travel: s.found.cities.length > 1 ? `${s.found.cities.length} cities. Every step was for G$.` : "Every step of it was for G$.",
    rhythm: s.rhythm.nightFinds > 0 ? "Some of your best finds happened after dark." : "You hunt in broad daylight, like a pro.",
    hid: s.hid.foundBy > 0 ? "Somebody's day got better because of you." : "Your drops are still out there, waiting.",
    shops: s.shops.top ? `${s.shops.top} knows your face by now.` : "You spent G$ like real money, because it is.",
    squad: s.friends > 0 ? "You brought people in. The hunt is better together." : "Next year, bring a friend along.",
  };
  const goals = [
    s.hid.count === 0 ? "Hide your first drop and watch someone find it" : "Hide a riddle drop that takes a week to crack",
    s.shops.visits === 0 ? "Spend G$ at a GoodSpot near you" : "Find a new GoodSpot and try it",
    s.friends === 0 ? "Bring one friend into the hunt" : "Grow your crew and climb the leaderboard",
  ];
  const shareLine = s.found.count > 0
    ? `My GoodDrops ${s.year}: ${s.found.count} ${s.found.count === 1 ? "drop" : "drops"} found. I'm ${p.title}.`
    : `My GoodDrops ${s.year}: I'm ${p.title}.`;
  return { persona: p.title, personaLine: p.line, quips, goals, shareLine };
}
