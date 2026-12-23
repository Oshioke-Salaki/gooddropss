import { fetchAllDrops } from "@/lib/subgraph";
import { resolveRoots, checkVerified } from "@/lib/roots";
import { getRedis, keys } from "@/lib/redis";
import { DROP_STATUS } from "@/types";
import type { CompConfig } from "@/lib/competition";
import { scoringWeights, isBigDrop, dropPoints, basePoints, networkBonus, circleWeigher, round2, shopDays, type ShopPayment } from "@/lib/compScoring";
import { listSpots } from "@/lib/spotStore";
import { lagosDay } from "@/lib/cashback/config";
import type { Redis } from "@upstash/redis";
import type { SpotPayment } from "@/types";

const ZERO = "0x0000000000000000000000000000000000000000";
const ADDR_RE = /^0x[0-9a-f]{40}$/;
/**
 * The closed-circle rule looks at who people played with from this long before
 * the race, not only during it. In a race's first hours a handful of players
 * all share the same few contacts and would look like a closed group; with a
 * month of history only real closed groups do. Points still come only from the race.
 */
const CIRCLE_HISTORY_SEC = 30 * 86_400;

export interface ReachClaimer {
  root: string;        // a person who claimed your drop(s)
  referred: boolean;   // did YOU refer them? (badge only)
  gG: number;          // total G$ that reached them via your claimed drops (whole G$)
  big: boolean;        // claimed at least one big drop of yours (worth more points)
  weight?: number;     // closed-circle weight, 0..1 (1 = counts in full)
}

export interface ScoreEntry {
  root: string;          // identity root (payout target) — always a VERIFIED human
  reach: number;         // distinct verified people who claimed YOUR in-window drops
  reachPts: number;      // drop points from them (a big drop's claimer counts more)
  bigReach: number;      // of `reach`, how many claimed a big drop of yours
  claims: number;        // distinct verified people whose in-window drops YOU claimed
  claimPts: number;      // claim points from them (each scaled by the closed-circle rule)
  refs: number;          // verified people you referred DURING the window
  shopDays?: number;     // days you paid a shop with G$ that count (capped)
  shopPts?: number;      // points from them
  depth: number;         // network bonus points from your downline's activity
  depthFresh: number;    // of `depth`, from people referred during the window
  downline: number;      // how many downline members contributed to that bonus
  base: number;          // reachPts + claims + refWeight × refs (your own activity)
  score: number;         // base + depth  (the rank key)
  circleCut: number;     // own points removed by the closed-circle rule (display)
  dropsClaimed: number;  // how many of your drops got claimed (display)
  gDropped: number;      // total G$ that actually reached people (whole G$)
  lastAt: number;        // unix secs of their most recent scoring event (tiebreak)
  claimers: ReachClaimer[];
  /** Other identity roots of the same person, folded into this entry (see aliasing). */
  aliases?: string[];
}

export interface CompStats {
  gCirculated: number;   // whole G$ that reached people via in-window claims
  drops: number;         // drops created in-window
  claims: number;        // drops claimed in-window
  referredUsers: number; // people referred in-window
}

export interface ScoreBoard { entries: ScoreEntry[]; stats: CompStats }

const EMPTY: ScoreBoard = { entries: [], stats: { gCirculated: 0, drops: 0, claims: 0, referredUsers: 0 } };
/** In-window G$ payments to live (or paused) shops, as recorded by the till. */
async function shopPaymentsInWindow(redis: Redis, cfg: CompConfig): Promise<{ spotOwner: string; spotWallet: string; p: SpotPayment }[]> {
  const spots = await listSpots(redis, ["active", "paused"], 5000);
  if (!spots.length) return [];
  const pipe = redis.pipeline();
  for (const s of spots) pipe.lrange(keys.spotPayments(s.id), 0, -1);
  const rows = await pipe.exec<(string | SpotPayment)[][]>();
  const out: { spotOwner: string; spotWallet: string; p: SpotPayment }[] = [];
  spots.forEach((s, i) => {
    for (const r of rows[i] ?? []) {
      try {
        const p = typeof r === "string" ? (JSON.parse(r) as SpotPayment) : r;
        if (!p?.payer || !p.verified || !(p.ts >= cfg.startsAt && p.ts < cfg.endsAt)) continue;
        out.push({ spotOwner: (s.ownerAddress ?? "").toLowerCase(), spotWallet: (s.wallet ?? "").toLowerCase(), p });
      } catch { /* skip a malformed row */ }
    }
  });
  return out;
}

const addTo = (m: Map<string, Set<string>>, k: string, v: string) => {
  let s = m.get(k); if (!s) { s = new Set(); m.set(k, s); } s.add(v);
};

// ── Competition scoring ──────────────────────────────────────────────────────
// Four ways to earn, folded into one score:
//   • REACH   — distinct verified people who CLAIMED a drop YOU created
//   • CLAIMS  — distinct verified people whose drops YOU claimed
//   • REFS    — verified people you REFERRED during the window
//   • DEPTH   — a fraction of your referees' base score (level 1) and your
//               referees' referees' base score (level 2) — a network bonus.
//   base  = drop points + claims + refWeight × refs   (a big drop's claimer is
//           worth bigDropPoints instead of 1)
//   score = base + network bonus, where each downline member's base is weighted
//           by level AND by whether they were referred during the window
//           (downlineWeights) or before it (legacyDownlineWeights).
// The rules themselves are pure and tested in lib/compScoring.
//
// Airtight & bounded:
//   • Every claimer is GoodDollar-verified on-chain; droppers are verified too.
//     A drop→claim pair only counts when BOTH are verified real humans, and all
//     of one person's wallets collapse to one identity root — no double counting.
//   • REACH/CLAIMS are DISTINCT-people counts → a 2-person G$ loop is capped at
//     reach 1 + claim 1 each and can't out-score someone who reaches many people.
//   • The referral tree is verified + immutable (first-referrer-wins). DEPTH is
//     only 2 levels, uses each downline member's BASE (never their depth, so no
//     runaway cascade), and never credits a node through itself (cycle guard).
// Fast: one cached subgraph read, one cached root multicall, one verification
// multicall, and a handful of batched Redis ops (mget/pipeline) — no per-user
// round-trips. Stateless: recomputed each read, nothing to corrupt or farm.
export async function computeScores(cfg: CompConfig): Promise<ScoreBoard> {
  const redis = getRedis();
  if (!redis) return EMPTY;

  const w = scoringWeights(cfg);
  const minWei = w.minDropWei;

  const drops = await fetchAllDrops();
  const inWin = (t: number) => t >= cfg.startsAt && t < cfg.endsAt;

  // ── Competition-wide stats (all in-window claims, independent of scoring) ──
  const claimsAll = drops.filter((d) => d.status === DROP_STATUS.Claimed && d.claimer !== ZERO && inWin(d.claimedAt));
  const stats: CompStats = {
    gCirculated: Math.round(Number(claimsAll.reduce((s, d) => s + d.amount, 0n) / 10n ** 18n)),
    drops: drops.filter((d) => inWin(d.createdAt)).length,
    claims: claimsAll.length,
    referredUsers: 0, // filled after refs are counted
  };

  // ── Scoring set: in-window claims of drops worth ≥ minDrop ──
  const claimed = claimsAll.filter((d) => d.amount >= minWei);
  // Shop payments only matter when the race gives points for them. A failed read
  // fails the whole board (the last good one is served), never a board without
  // shop points: after the race that board would be saved for good.
  const shopPays = w.shopPoints > 0
    ? (await shopPaymentsInWindow(redis, cfg)).filter((x) => BigInt(x.p.amount) >= w.shopMinWei)
    : [];
  if (claimed.length === 0 && shopPays.length === 0 && (await redis.scard(keys.compReferrers(cfg.id))) === 0) return { entries: [], stats };

  const addrs = new Set<string>();
  for (const d of claimed) { addrs.add(d.dropper.toLowerCase()); addrs.add(d.claimer.toLowerCase()); }
  for (const x of shopPays) {
    addrs.add(x.p.payer.toLowerCase());
    if (ADDR_RE.test(x.spotOwner)) addrs.add(x.spotOwner);
    if (ADDR_RE.test(x.spotWallet)) addrs.add(x.spotWallet);
  }
  // Claims from the month before the race, for the closed-circle rule only.
  const earlier = w.circleFull === null ? [] : drops.filter((d) =>
    d.status === DROP_STATUS.Claimed && d.claimer !== ZERO && d.amount >= minWei
    && d.claimedAt >= cfg.startsAt - CIRCLE_HISTORY_SEC && d.claimedAt < cfg.startsAt);
  const historyAddrs = earlier.flatMap((d) => [d.dropper.toLowerCase(), d.claimer.toLowerCase()]);
  const roots = await resolveRoots([...addrs, ...historyAddrs]);

  // One person, one row. A GoodDollar root can change: when a verification lapses
  // and the wallet re-verifies on its own, it becomes a NEW root. Their referral
  // ACCOUNT, though, is bound once and never moves (keys.refAccount), so their
  // referrals and network stay on the old key while new drops and claims land on
  // the new one, splitting them in two. Fold every root into the account it's
  // bound to, so it's all scored together. The binding is only ever written for
  // a referrer's own wallet and root, so this can't merge two different people.
  const rawRoots = [...new Set([...addrs, ...historyAddrs].map((a) => roots.get(a) ?? a))];
  const acctRaw = rawRoots.length ? await redis.mget<(string | null)[]>(...rawRoots.map((r) => keys.refAccount(r))) : [];
  const aliasOf = new Map<string, string>();
  rawRoots.forEach((r, i) => {
    const a = acctRaw[i]?.toLowerCase();
    if (a && ADDR_RE.test(a) && a !== r) aliasOf.set(r, a);
  });
  const foldedInto = new Map<string, Set<string>>();
  for (const [r, a] of aliasOf) addTo(foldedInto, a, r);
  const rootOf = (a: string) => {
    const r = roots.get(a.toLowerCase()) ?? a.toLowerCase();
    return aliasOf.get(r) ?? r;
  };

  const dropperClaimers = new Map<string, Map<string, bigint>>();
  // dropper → claimers who got at least one BIG drop from them.
  const bigClaimers = new Map<string, Set<string>>();
  const claimerDroppers = new Map<string, Set<string>>();
  const dropCount = new Map<string, number>();
  // Most recent scoring event per person — used to break ties by recency so the
  // order is both meaningful and perfectly stable between renders.
  const lastAt = new Map<string, number>();
  const touch = (root: string, t: number) => { if (t > (lastAt.get(root) ?? 0)) lastAt.set(root, t); };
  for (const d of claimed) {
    const dr = rootOf(d.dropper), cl = rootOf(d.claimer);
    if (dr === cl) continue;
    let m = dropperClaimers.get(dr); if (!m) { m = new Map(); dropperClaimers.set(dr, m); }
    m.set(cl, (m.get(cl) ?? 0n) + d.amount);
    if (isBigDrop(d.amount, w)) addTo(bigClaimers, dr, cl);
    addTo(claimerDroppers, cl, dr);
    dropCount.set(dr, (dropCount.get(dr) ?? 0) + 1);
    touch(dr, d.claimedAt); touch(cl, d.claimedAt);
  }

  // Shop days per person. A payment into a shop the payer owns (any wallet of
  // the same person) never counts.
  const shopInput: ShopPayment[] = shopPays.map((x) => {
    const payerRoot = rootOf(x.p.payer);
    const own = [x.spotOwner, x.spotWallet].filter((a) => ADDR_RE.test(a)).map(rootOf);
    return { payerRoot, ownerRoot: own.includes(payerRoot) ? payerRoot : own[0] ?? "", amountWei: BigInt(x.p.amount), day: lagosDay(x.p.ts) };
  });
  const shopDaysOf = shopDays(shopInput, w);
  for (const x of shopPays) { const r = rootOf(x.p.payer); if (shopDaysOf.has(r)) touch(r, x.p.ts); }

  const enrolledReferrers = ((await redis.smembers<string[]>(keys.compReferrers(cfg.id))) ?? []).map((r) => r.toLowerCase());

  // ── Referral tree: parent (referredBy) of every candidate, then grandparents ──
  const candidates = [...new Set([...dropperClaimers.keys(), ...claimerDroppers.keys(), ...enrolledReferrers, ...shopDaysOf.keys()])];
  if (candidates.length === 0) return { entries: [], stats };

  const parentRaw = await redis.mget<(string | null)[]>(...candidates.map((c) => keys.referredBy(c)));
  const parentOf = new Map<string, string | null>();
  candidates.forEach((c, i) => parentOf.set(c, parentRaw[i] ? parentRaw[i]!.toLowerCase() : null));

  const parents = [...new Set(candidates.map((c) => parentOf.get(c)).filter((x): x is string => !!x))];
  const gpRaw = parents.length ? await redis.mget<(string | null)[]>(...parents.map((p) => keys.referredBy(p))) : [];
  const grandOf = new Map<string, string | null>(); // referredBy of each parent
  parents.forEach((p, i) => grandOf.set(p, gpRaw[i] ? gpRaw[i]!.toLowerCase() : null));
  const grandparents = [...new Set(parents.map((p) => grandOf.get(p)).filter((x): x is string => !!x))];

  // ── Verification, made STICKY so points never vanish when a 3-day/6-month
  // GoodDollar verification lapses. A root counts as verified if it is:
  //   • verified right now (filterVerified), OR
  //   • ever seen verified earlier this competition (persisted set), OR
  //   • a claimer of an in-window drop — claiming reverts on-chain unless verified,
  //     so the claim is permanent proof, OR
  //   • someone who was referred (referredBy set) — referral crediting requires the
  //     invitee to pass verification, so the credit is permanent proof too.
  // The last two are read from durable history (subgraph + referral map), so a
  // lapsed person's already-earned points are restored automatically on recompute —
  // no migration needed — and nobody unverified can slip in.
  const involvedArr = [...new Set([...candidates, ...parents, ...grandparents])];
  const { ok: live, confirmed } = await checkVerified(involvedArr);
  const seenKey = keys.compVerifiedSeen(cfg.id);
  const seenPrev = new Set<string>((await redis.smembers<string[]>(seenKey)) ?? []);
  const provenByClaim = claimerDroppers; // keys = roots that claimed in-window (on-chain proof)
  const verified = new Set<string>();
  for (const r of involvedArr) if (live.has(r) || seenPrev.has(r) || provenByClaim.has(r) || !!parentOf.get(r)) verified.add(r);
  // Persist anyone newly PROVEN verified (not those let through because the chain
  // didn't answer: that pass is for this read only) so a later lapse can't erase their points.
  const toPersist = [...new Set([...confirmed, ...provenByClaim.keys()])].filter((r) => !seenPrev.has(r));
  if (toPersist.length) {
    try { await redis.sadd(seenKey, toPersist[0], ...toPersist.slice(1)); await redis.expire(seenKey, 60 * 60 * 24 * 120); } catch { /* best-effort */ }
  }
  // Paused players (proven GPS faking) are scored like everyone else so the
  // people who played with them keep every point, then left out of the ranking
  // below: they can never place or win.
  // Read strictly: if the list can't be read, fail rather than rank a paused player.
  const paused = new Set(((await redis.smembers<string[]>(keys.banned())) ?? []).map((r) => r.toLowerCase()));
  // A pause is stored under the person's identity; their row may sit under their
  // referral account instead, so cover that too.
  for (const r of [...paused]) { const a = aliasOf.get(r); if (a) paused.add(a); }
  const verifiedCandidates = candidates.filter((c) => verified.has(c));

  // ── In-window referral counts — one pipelined round-trip ──
  // One ZRANGE (withScores) per candidate gives BOTH the count and the credit
  // timestamps — same single round trip a ZCOUNT would cost, but it also feeds the
  // recency tiebreak below.
  const refsOf = new Map<string, number>();
  const refRoots = verifiedCandidates;
  if (refRoots.length) {
    const pipe = redis.pipeline();
    for (const r of refRoots) {
      pipe.zrange(keys.referralCredited(r), cfg.startsAt, cfg.endsAt - 1, { byScore: true, withScores: true });
    }
    const rows = await pipe.exec<(string | number)[][]>();
    refRoots.forEach((r, i) => {
      const flat = rows[i] ?? [];
      const n = Math.floor(flat.length / 2);
      refsOf.set(r, n);
      for (let j = 1; j < flat.length; j += 2) touch(r, Number(flat[j]));
    });
  }
  stats.referredUsers = [...refsOf.values()].reduce((s, n) => s + n, 0);

  // ── Base score per verified candidate ──
  // Closed-circle rule: everyone each person dropped for or claimed from.
  const contacts = new Map<string, Set<string>>();
  for (const [dr, m] of dropperClaimers) for (const cl of m.keys()) { addTo(contacts, dr, cl); addTo(contacts, cl, dr); }
  for (const d of earlier) {
    const dr = rootOf(d.dropper), cl = rootOf(d.claimer);
    if (dr !== cl) { addTo(contacts, dr, cl); addTo(contacts, cl, dr); }
  }
  const circle = circleWeigher(contacts, w.circleFull);

  interface Base { reach: number; reachPts: number; bigReach: number; claims: number; claimPts: number; refs: number; shopDays: number; shopPts: number; base: number; circleCut: number; gDropped: number; dropsClaimed: number; claimers: ReachClaimer[] }
  const baseOf = new Map<string, Base>();
  for (const root of verifiedCandidates) {
    const cm = dropperClaimers.get(root);
    const big = bigClaimers.get(root);
    const claimers: ReachClaimer[] = cm
      ? [...cm.entries()].filter(([cl]) => verified.has(cl)).map(([cl, wei]) => ({
          root: cl, referred: parentOf.get(cl) === root, gG: Math.round(Number(wei / 10n ** 16n) / 100), big: !!big?.has(cl),
          weight: circle(root, cl),
        }))
      : [];
    const reach = claimers.length;
    const reachPts = round2(dropPoints(claimers, w));
    const bigReach = claimers.filter((c) => c.big).length;
    const myDroppers = claimerDroppers.get(root) ? [...claimerDroppers.get(root)!].filter((dr) => verified.has(dr)) : [];
    const claims = myDroppers.length;
    const claimPts = round2(myDroppers.reduce((t, dr) => t + circle(root, dr), 0));
    const refs = refsOf.get(root) ?? 0;
    const sDays = shopDaysOf.get(root) ?? 0;
    const shopPts = round2(w.shopPoints * sDays);
    const base = basePoints({ dropPts: reachPts, claims: claimPts, refs, shopDays: sDays }, w);
    const fullBase = basePoints({ dropPts: dropPoints(claimers.map((c) => ({ big: c.big })), w), claims: myDroppers.length, refs, shopDays: sDays }, w);
    const circleCut = round2(fullBase - base);
    const gDropped = claimers.reduce((s, c) => s + c.gG, 0);
    claimers.sort((a, b) => Number(b.referred) - Number(a.referred) || Number(b.big) - Number(a.big) || b.gG - a.gG);
    baseOf.set(root, { reach, reachPts, bigReach, claims, claimPts, refs, shopDays: sDays, shopPts, base, circleCut, gDropped, dropsClaimed: dropCount.get(root) ?? 0, claimers });
  }

  // ── Depth (network) bonus ──
  // Whether each active person was referred DURING the window decides how much
  // they're worth to their network: their referral's credit time, one pipelined
  // ZSCORE each. Unknown counts as "before" (the smaller weight), never more.
  const active = [...baseOf.entries()].filter(([node, b]) => b.base > 0 && !!parentOf.get(node)).map(([node]) => node);
  const joinedAt = new Map<string, number>();
  if (active.length) {
    const pipe = redis.pipeline();
    for (const node of active) pipe.zscore(keys.referralCredited(parentOf.get(node)!), node);
    const scores = await pipe.exec<(number | string | null)[]>();
    active.forEach((node, i) => { const t = Number(scores[i]); if (scores[i] != null && Number.isFinite(t)) joinedAt.set(node, t); });
  }
  const net = networkBonus({
    base: new Map([...baseOf].map(([r, b]) => [r, b.base])),
    parentOf, grandOf, verified, paused,
    joinedInWindow: (node) => { const t = joinedAt.get(node); return t !== undefined && inWin(t); },
  }, w);
  const depthOf = net.depth, downlineOf = net.downline;

  // ── Assemble entries: verified candidates + any verified ancestor who earned depth ──
  const allRoots = new Set<string>([...baseOf.keys(), ...depthOf.keys()]);
  const entries: ScoreEntry[] = [];
  for (const root of allRoots) {
    if (paused.has(root)) continue;
    const b = baseOf.get(root);
    const depth = round2(depthOf.get(root) ?? 0);
    const base = b?.base ?? 0;
    const score = round2(base + depth);
    if (score <= 0) continue;
    entries.push({
      root,
      reach: b?.reach ?? 0, reachPts: b?.reachPts ?? 0, bigReach: b?.bigReach ?? 0,
      claims: b?.claims ?? 0, claimPts: b?.claimPts ?? 0, refs: b?.refs ?? refsOf.get(root) ?? 0,
      shopDays: b?.shopDays ?? 0, shopPts: b?.shopPts ?? 0,
      depth, depthFresh: round2(net.fresh.get(root) ?? 0), downline: downlineOf.get(root)?.size ?? 0, base,
      score, circleCut: b?.circleCut ?? 0, dropsClaimed: b?.dropsClaimed ?? 0, gDropped: b?.gDropped ?? 0,
      lastAt: lastAt.get(root) ?? 0, claimers: b?.claimers ?? [],
      ...(foldedInto.has(root) ? { aliases: [...foldedInto.get(root)!] } : {}),
    });
  }

  // Rank: score, then RECENCY (whoever scored most recently sits above a tied
  // rival — so a fresh point visibly moves you up), then G$ moved, then a stable
  // key so the order can never shuffle between renders.
  entries.sort((a, b) =>
    b.score - a.score || b.lastAt - a.lastAt || b.gDropped - a.gDropped || a.root.localeCompare(b.root));
  return { entries, stats };
}
