// December season forms: the feedback challenge and the content competition.
// Pure rules shared by the pages and the API routes, so both check the same way.

/** Sat 12 Dec 2026, 10:00 WAT. */
export const SEASON_FORMS_OPEN = 1797066000;
/** Feedback closes Mon 21 Dec 2026, 6 pm WAT (extended from 19 Dec, then from noon on 21 Dec). */
export const FEEDBACK_CLOSES = Date.UTC(2026, 11, 21, 17, 0, 0) / 1000;
/** Content entries close Wed 30 Dec 2026, 23:59:59 WAT. */
export const CONTENT_CLOSES = Date.UTC(2026, 11, 30, 22, 59, 59) / 1000;

export type FormWindow = "soon" | "open" | "closed";
export function formWindow(closes: number, now = Math.floor(Date.now() / 1000)): FormWindow {
  if (now < SEASON_FORMS_OPEN) return "soon";
  return now > closes ? "closed" : "open";
}

export const ANSWER_MAX = 600;
export const ANSWER_MIN = 3;

/** Collapse whitespace, drop control characters, trim and cap. */
export function cleanText(v: unknown, max = ANSWER_MAX): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

// ── Feedback ────────────────────────────────────────────────────────────────

export type FeedbackKind = "player";

export interface Question {
  id: string;
  label: string;
  hint?: string;
  required: boolean;
  /** A short pick list; otherwise a free text answer. */
  choices?: { id: string; label: string }[];
}

export const PLAYER_QUESTIONS: Question[] = [
  { id: "why", label: "Why do you play GoodDrops?", required: true },
  { id: "stop", label: "What almost made you stop playing, or annoys you?", required: true },
  { id: "confusing", label: "Is anything confusing? What?", required: false },
  { id: "add", label: "If you could add one thing to GoodDrops, what would it be?", required: true },
  {
    id: "withdrawn", label: "Have you cashed out G$ to your bank yet?", required: true,
    choices: [
      { id: "yes", label: "Yes" },
      { id: "not_yet", label: "Not yet" },
      { id: "didnt_know", label: "I didn't know I could" },
    ],
  },
  {
    id: "heard", label: "How did you first hear about GoodDrops?", required: true,
    choices: [
      { id: "friend", label: "A friend" },
      { id: "x", label: "X (Twitter)" },
      { id: "group", label: "WhatsApp or Telegram group" },
      { id: "campus", label: "Campus event" },
      { id: "other", label: "Somewhere else" },
    ],
  },
];

export function questionsFor(kind: FeedbackKind): Question[] {
  void kind; // one form now; the kind stays so stored entries and keys keep their shape
  return PLAYER_QUESTIONS;
}

export function isFeedbackKind(v: unknown): v is FeedbackKind {
  return v === "player";
}

/**
 * Check answers against the questions. Returns the cleaned answers, or an error
 * a player can act on. Unknown fields are dropped.
 */
export function checkAnswers(kind: FeedbackKind, raw: unknown):
  { ok: true; answers: Record<string, string> } | { ok: false; error: string } {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const answers: Record<string, string> = {};
  for (const q of questionsFor(kind)) {
    const v = cleanText(src[q.id]);
    if (q.choices) {
      if (!v) { if (q.required) return { ok: false, error: `Pick an answer for "${q.label}"` }; continue; }
      if (!q.choices.some((c) => c.id === v)) return { ok: false, error: `Pick an answer for "${q.label}"` };
      answers[q.id] = v;
      continue;
    }
    if (!v) { if (q.required) return { ok: false, error: `Answer "${q.label}"` }; continue; }
    if (v.length < ANSWER_MIN) return { ok: false, error: `Say a little more for "${q.label}"` };
    answers[q.id] = v;
  }
  return { ok: true, answers };
}

export interface FeedbackEntry {
  kind: FeedbackKind;
  /** The person (GoodDollar identity) who sent it; filled from the storage slot when read. */
  person?: string;
  wallet: string;
  username: string | null;
  verified: boolean;
  answers: Record<string, string>;
  ts: number;
}

// ── Content competition ─────────────────────────────────────────────────────

export type ContentCategory = "video" | "thread" | "cashout";

export const CONTENT_CATEGORIES: { id: ContentCategory; label: string; hint: string }[] = [
  { id: "video", label: "Video", hint: "A short video of you hunting, hiding or finding drops in the app." },
  { id: "thread", label: "Thread or flyer", hint: "A thread, or a flyer you designed, that explains GoodDrops to someone new." },
  { id: "cashout", label: "Cash-out story", hint: "A real cash-out from G$ in the app to naira in your bank. Hide account numbers and balances." },
];

export function isContentCategory(v: unknown): v is ContentCategory {
  return v === "video" || v === "thread" || v === "cashout";
}

/** X accounts every content post must tag, or it isn't considered. */
export const CONTENT_TAGS = ["gooddropss", "usegoodcash", "gooddollarorg", "Celo"] as const;
/** X accounts every entrant must follow, or their entries aren't considered. */
export const CONTENT_FOLLOWS = ["gooddropss", "usegoodcash"] as const;

/** Entries one person can send in each category. */
export const ENTRIES_PER_CATEGORY = 3;

/**
 * A link to a post on X (the competition is X only), made canonical so the same
 * post can't be entered twice: twitter.com becomes x.com, no query string, no
 * fragment, lowercase host, no trailing slash. Null when it isn't an X post.
 */
export function normalizePostUrl(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim();
  if (!s || s.length > 400) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.)/, "");
  if (host !== "x.com" && host !== "twitter.com") return null;
  const path = u.pathname.replace(/\/+$/, "");
  // A profile page is not a post: posts have /status/<id>. Anything after the id
  // (/photo/1, /video/1, /analytics) points at the same post, so it's dropped.
  const m = /^(\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status\/\d+)(?:\/(?:photo|video|analytics|quotes|retweets|likes)(?:\/\d+)?)?$/.exec(path);
  return m ? `https://x.com${m[1]}` : null;
}

/** The post's id from a link normalizePostUrl returned: the same post under any name in the path. */
export function postId(url: string): string | null {
  return /\/status\/(\d+)$/.exec(url)?.[1] ?? null;
}

/** An X handle without the @, or null. */
export function cleanHandle(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const h = v.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/\/.*$/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : null;
}

export interface ContentEntry {
  id: string;
  category: ContentCategory;
  url: string;
  handle: string;
  wallet: string;
  username: string | null;
  ts: number;
}

/**
 * Entries as stored, one JSON string each (the Redis client may hand them back
 * already parsed). Anything malformed is skipped rather than failing the list.
 */
export function parseContentEntries(raw: unknown): ContentEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ContentEntry[] = [];
  for (const item of raw) {
    try {
      const v = typeof item === "string" ? JSON.parse(item) : item;
      if (v && typeof v === "object" && typeof v.id === "string" && isContentCategory(v.category) && typeof v.url === "string")
        out.push(v as ContentEntry);
    } catch { /* skip */ }
  }
  return out;
}

/** A stored feedback answer, or null if it's malformed. */
/** Most feedback answers one person can send (they can come back and add more). */
export const FEEDBACK_PER_PERSON = 10;

/** Storage slot for a person's nth answer: the first keeps the plain identity, later ones are numbered. */
export function feedbackField(root: string, n: number): string {
  return n <= 1 ? root : `${root}#${n}`;
}

/** The person a storage slot belongs to. */
export function personOfField(field: string): string {
  return field.split("#")[0];
}

export function parseFeedbackEntry(raw: unknown): FeedbackEntry | null {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return v && typeof v === "object" && isFeedbackKind(v.kind) && v.answers && typeof v.answers === "object"
      ? (v as FeedbackEntry) : null;
  } catch { return null; }
}
