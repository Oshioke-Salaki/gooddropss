// Event facts for badges: how the events someone hosted did, and the events
// they found G$ at. Pure, so the rules are tested without Redis or the chain.
//
// Rules that keep the numbers honest:
//   • Only approved events that have started count.
//   • Only drops hidden by the event's hosts count (same rule as the event page),
//     so nobody can tag their own drops onto someone else's event.
//   • People are identity roots: one person with three wallets is one person,
//     and a host finding their own event's drops never counts towards it.

import { hostsOf, type GdEvent } from "@/lib/events";
import type { EventFacts, HostedEvent } from "@/lib/badges";
import { DROP_STATUS, type Drop } from "@/types";

const ZERO = "0x0000000000000000000000000000000000000000";
const HOUR_S = 3600;

export interface EventFactsInput {
  /** The person's identity root. */
  root: string;
  /** Events that might matter: ones they host, and ones they found drops at. */
  events: GdEvent[];
  /** Event-tagged drops by event id (any dropper; host drops are picked here). */
  dropsByEvent: Map<string, Drop[]>;
  /** Wallet -> identity root, lowercased; unknown wallets are their own root. */
  rootOf: (wallet: string) => string;
  now: number;
}

export function eventBadgeFacts(a: EventFactsInput): EventFacts {
  const me = a.root.toLowerCase();
  const hosted: HostedEvent[] = [];
  let attended = 0;
  let firstFinds = 0;
  const seen = new Set<string>();

  for (const e of a.events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    if (e.status !== "approved" || e.startsAt > a.now) continue;

    const hosts = hostsOf(e);
    const hostRoots = new Set([...hosts].map(a.rootOf));
    const drops = (a.dropsByEvent.get(e.id) ?? []).filter((d) => hosts.has(d.dropper.toLowerCase()));
    const finds = drops.filter((d) => d.status === DROP_STATUS.Claimed && d.claimer && d.claimer.toLowerCase() !== ZERO);

    if (hostRoots.has(me)) {
      const people = new Set<string>();
      let firstHour = 0;
      for (const d of finds) {
        const who = a.rootOf(d.claimer);
        if (hostRoots.has(who)) continue;
        people.add(who);
        if (d.claimedAt >= e.startsAt && d.claimedAt < e.startsAt + HOUR_S) firstHour++;
      }
      hosted.push({
        hunters: people.size,
        drops: drops.length,
        claims: finds.length,
        firstHour,
        cohost: a.rootOf(e.organizer) !== me,
      });
      continue; // a host doesn't "attend" their own event
    }

    if (finds.some((d) => a.rootOf(d.claimer) === me)) {
      attended++;
      const first = finds
        .filter((d) => d.claimedAt > 0)
        .reduce<Drop | null>((f, d) => (!f || d.claimedAt < f.claimedAt || (d.claimedAt === f.claimedAt && d.id < f.id) ? d : f), null);
      if (first && a.rootOf(first.claimer) === me) firstFinds++;
    }
  }
  return { hosted, attended, firstFinds };
}
