// Server only. The real-world inputs to the referral ledger (lib/referralLedger),
// kept apart so the ledger itself can be tested without a chain or an indexer.

import { getRedis, keys } from "@/lib/redis";
import { resolveIdentityRootStrict, isVerifiedHuman } from "@/lib/identityRoot";
import { fetchHasActivity, fetchFirstActivityAt } from "@/lib/subgraph";
import { getCompConfig, inCompWindow, getRefCompConfig, inRefCompWindow } from "@/lib/competition";
import { tryRefPayout } from "@/lib/refPayout";
import { getInviteBonusConfig, inInviteBonusWindow, inviteBonusG, registerInviteBonus } from "@/lib/inviteBonus";
import { tryInviteBonusPayout } from "@/lib/inviteBonusServer";
import type { LedgerDeps } from "@/lib/referralLedger";

/**
 * @param payout pay what a new referral earned (referral prizes, the invitee's
 *   welcome) right away: the inline routes. The sweep passes false and pays once
 *   at the end of its run.
 */
export function ledgerDeps({ payout = true }: { payout?: boolean } = {}): LedgerDeps {
  return {
    resolveRoot: resolveIdentityRootStrict,
    isVerified: isVerifiedHuman,
    // Fresh: a settle usually follows a claim by seconds, so don't read a stale copy.
    hasActivity: (a) => fetchHasActivity(a, { fresh: true }),
    firstActivityAt: (l) => fetchFirstActivityAt(l, { fresh: true }),
    async onCredited({ account, inviteeRoot, inviteeWallet, at }) {
      const redis = getRedis();
      if (!redis) return;
      // Enrol the referrer in whichever competitions are live at the credit time.
      // They run independently, so a referral can count toward any, all or none.
      let bonusG: number | undefined, bonusFrom: string | undefined;
      try {
        const [cfg, refCfg, ibCfg] = await Promise.all([getCompConfig(redis), getRefCompConfig(redis), getInviteBonusConfig(redis)]);
        const enrol: Promise<unknown>[] = [];
        if (inCompWindow(cfg, at)) enrol.push(redis.sadd(keys.compReferrers(cfg.id), account));
        if (inRefCompWindow(refCfg, at)) enrol.push(redis.sadd(keys.compReferrers(refCfg.id), account));
        if (inInviteBonusWindow(ibCfg, at)) enrol.push(redis.sadd(keys.compReferrers(ibCfg.id), account));
        if (enrol.length) await Promise.all(enrol);
        // The invitee's welcome. Only with their own verified wallet: the admin
        // "credit a missed referral" tool passes the wallet it checked, and a
        // referral without one never pays a guessed address.
        if (inviteeWallet && inInviteBonusWindow(ibCfg, at)) {
          const r = await registerInviteBonus(redis, ibCfg, { inviteeRoot, wallet: inviteeWallet, referrer: account, at });
          if (r.kind === "owed") { bonusG = inviteBonusG(ibCfg); bonusFrom = ibCfg.sponsor; }
        }
      } catch (e) { console.error("[referral/enrol]", e); }
      // Money moves now, one sender at a time. Neither ever throws; the cron sweeps leftovers.
      if (payout) {
        if (bonusG) await tryInviteBonusPayout();
        await tryRefPayout();
      }
      return bonusG ? { bonusG, bonusFrom } : undefined;
    },
  };
}
