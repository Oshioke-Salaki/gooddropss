// Server-side awarding. Earned badges are append-only: once awarded, never
// taken back. Limited badges hand out numbered copies and never more than
// their cap, even when many people qualify in the same second.
//
// Written against the small Kv interface, so the tests run on FakeRedis.

import { keys } from "@/lib/redis";
import type { Kv } from "@/lib/alwaysOn/store";
import type { BadgeDef } from "@/lib/badges";

export interface Awarded {
  /** Badge ids awarded on this call. */
  ids: string[];
  /** Copy numbers for Limited badges awarded on this call. */
  serials: Map<string, number>;
}

/** Award `eligible` (badges this person qualifies for and doesn't hold yet). */
export async function awardBadges(kv: Kv, root: string, eligible: BadgeDef[], now: number): Promise<Awarded> {
  const r = root.toLowerCase();
  const out: Awarded = { ids: [], serials: new Map() };

  const open = eligible.filter((d) => !d.cap);
  if (open.length) {
    const p = kv.pipeline();
    for (const d of open) {
      p.zadd(keys.badgesOf(r), { score: now, member: d.id });
      p.sadd(keys.badgeHolders(d.id), r);
    }
    await p.exec();
    out.ids.push(...open.map((d) => d.id));
  }

  for (const d of eligible.filter((x) => x.cap)) {
    const n = await claimCopy(kv, r, d.id, d.cap!, now);
    if (n !== null) { out.ids.push(d.id); out.serials.set(d.id, n); }
  }
  return out;
}

/** One numbered copy of a Limited badge, or null when they're all gone (or this person's claim is already under way). */
async function claimCopy(kv: Kv, root: string, id: string, cap: number, now: number): Promise<number | null> {
  // Two loads of the same wall at once must not take two copies for one person.
  if ((await kv.set(keys.badgeClaimLock(id, root), 1, { nx: true, ex: 30 })) === null) return null;
  try {
    if (await kv.get(keys.badgeSerial(id, root))) return null; // already has one
    const n = await kv.incrby(keys.badgeIssued(id), 1);
    if (n > cap) {
      await kv.incrby(keys.badgeIssued(id), -1);
      return null;
    }
    const p = kv.pipeline();
    p.set(keys.badgeSerial(id, root), n);
    p.zadd(keys.badgesOf(root), { score: now, member: id });
    p.sadd(keys.badgeHolders(id), root);
    await p.exec();
    return n;
  } finally {
    await kv.del(keys.badgeClaimLock(id, root));
  }
}

/** For the wall: copies handed out per Limited badge, and this person's copy numbers. */
export async function limitedState(kv: Kv, root: string, ids: string[]): Promise<{ issued: Map<string, number>; serial: Map<string, number> }> {
  const issued = new Map<string, number>(), serial = new Map<string, number>();
  if (!ids.length) return { issued, serial };
  const r = root.toLowerCase();
  const raw = await kv.mget<(number | string | null)[]>(...ids.map(keys.badgeIssued), ...ids.map((id) => keys.badgeSerial(id, r)));
  ids.forEach((id, i) => {
    issued.set(id, Number(raw[i] ?? 0) || 0);
    const s = Number(raw[ids.length + i] ?? 0) || 0;
    if (s) serial.set(id, s);
  });
  return { issued, serial };
}
