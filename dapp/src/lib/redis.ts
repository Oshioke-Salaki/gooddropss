import { Redis } from "@upstash/redis";

// Returns null if Upstash is not configured — all callers handle this gracefully.
export function getRedis(): Redis | null {
  const url   = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return new Redis({
    url,
    token,
    // Fail fast: the default (5 retries, exponential backoff) makes API routes
    // hang for 20–30s when the network blips. One quick retry, then callers'
    // graceful fallbacks kick in.
    retry: { retries: 1, backoff: () => 300 },
  });
}

// ── Key helpers ───────────────────────────────────────────────────────────────
export const keys = {
  subscription:     (address: string) => `sub:${address.toLowerCase()}`,
  // Index of every push-subscribed address — lets background jobs enumerate
  // subscribers (nearby-drop broadcast, re-verify reminders).
  subscribersIndex: ()                => `gd:subs:index`,
  // Opt-in coarse hunter locations for "drop near you" alerts. Hash addr→"lat,lng,ts".
  huntersLoc:       ()                => `gd:hunters:loc`,
  // Per-hunter cooldowns so we never spam.
  hunterNearbyCd:   (address: string) => `gd:hunter:nearbycd:${address.toLowerCase()}`,
  reverifyReminded: (address: string) => `gd:reverify:reminded:${address.toLowerCase()}`,
  reverifyCursor:   ()                => `gd:reverify:cursor`,
  // Weekly recap push — rotating cursor, plus a per-week "sent" marker (TTL'd)
  // so the hourly Monday runs never message anyone twice.
  recapCursor:      (week: number)    => `gd:recap:cursor:${week}`,
  recapSent:        (week: number, address: string) => `gd:recap:sent:${week}:${address.toLowerCase()}`,
  // Cross-instance cache of wallet → GoodDollar identity root. Roots change only
  // on connect/disconnect, so this is safe to cache for a day and saves an RPC
  // read on nearly every stats API call (a big Active-CPU saver on Vercel).
  identityRoot:     (addr: string)    => `gd:idroot:${addr.toLowerCase()}`,
  // Presence ledger — GPS-verified claims per identity root (the badge/set/API substrate)
  presence:         (root: string)    => `gd:presence:${root.toLowerCase()}`,
  // Presence badges — custom defs + sets (hashes), earned (zset: id→earnedAt), holder counts
  badgeDefs:        ()                => `gd:badge:defs`,
  badgeSets:        ()                => `gd:badge:sets`,
  badgesOf:         (root: string)    => `gd:badges:${root.toLowerCase()}`,
  badgeHolders:     (badgeId: string) => `gd:badge:holders:${badgeId}`,
  badgeMinted:      (root: string)    => `gd:badge:minted:${root.toLowerCase()}`,   // Set of on-chain-minted badgeIds
  badgeMintLock:    (root: string, badgeId: string) => `gd:badge:mintlock:${root.toLowerCase()}:${badgeId}`,
  // Limited badges: copies handed out so far, each holder's copy number, and a short lock per person
  badgeIssued:      (badgeId: string) => `gd:badge:issued:${badgeId}`,
  badgeSerial:      (badgeId: string, root: string) => `gd:badge:serial:${badgeId}:${root.toLowerCase()}`,
  badgeClaimLock:   (badgeId: string, root: string) => `gd:badge:claimlock:${badgeId}:${root.toLowerCase()}`,
  // Anti-spoof shadow log — flagged (not necessarily blocked) claim attempts
  spoofFlags:       ()                => `gd:spoof:flags`,
  // Identity roots paused from claiming (proven location cheating). See lib/bans.
  banned:           ()                => `gd:banned`,
  bannedMeta:       ()                => `gd:banned:meta`,   // Hash root → JSON { at, reason }
  // Accounts claiming far apart on one connection (lib/sharedConnection)
  connClaims:       (conn: string)    => `gd:conn:c:${conn}`,
  connMatches:      ()                => `gd:conn:matches`,
  connDismissed:    ()                => `gd:conn:dismissed`,  // Hash "root|root" → when an admin said it's fine
  // Player money check (lib/playerMoney): G$ history already read, so no block is asked for twice
  teamSent:         ()                => `gd:pm:sent`,
  playerMoney:      (root: string)    => `gd:pm:p:${root.toLowerCase()}`,
  playerMoneyAsk:   (root: string, state: string) => `gd:pm:ask:${root.toLowerCase()}:${state}`,
  playerMoneyAsked: (day: string)     => `gd:pm:asked:${day}`,
  // Gas top-up faucet — layered anti-drain limits
  gasCooldown:      (root: string)    => `gd:gas:cd:${root.toLowerCase()}`,      // min gap between top-ups
  gasMonthly:       (root: string)    => `gd:gas:month:${root.toLowerCase()}`,   // rolling 30d counter
  gasDaily:         (date: string)    => `gd:gas:day:${date}`,                   // global circuit breaker
  gasIpDaily:       (ip: string, date: string) => `gd:gas:ip:${ip}:${date}`,     // per-IP secondary cap
  gasLock:          (root: string)    => `gd:gas:lock:${root.toLowerCase()}`,    // double-send guard
  gasLog:           ()                => `gd:gas:log`,                           // audit trail (list)
  sponsorDay:       (date: string)    => `gd:sp:day:${date}`,                     // global sponsored ops per day
  sponsorWho:       (who: string, date: string) => `gd:sp:who:${who.toLowerCase()}:${date}`, // per identity root
  sponsorOp:        (sender: string, nonce: string) => `gd:sp:op:${sender.toLowerCase()}:${nonce}`, // count each op once
  // Our own gas server (lib/gasServer): pays the network fee for email wallets.
  gwMode:           ()                => `gd:gw:mode`,                            // off / testers / share / everyone
  gwOp:             (id: string)      => `gd:gw:op:${id}`,                         // one signed request, by its hash
  gwSlot:           (sender: string, nonce: string) => `gd:gw:slot:${sender.toLowerCase()}:${nonce}`, // one request per wallet nonce
  gwNext:           (wallet: string)  => `gd:gw:next:${wallet.toLowerCase()}`,     // the gas wallet's next nonce
  gwOut:            (wallet: string)  => `gd:gw:out:${wallet.toLowerCase()}`,      // sent and not yet confirmed
  gwDone:           (wallet: string)  => `gd:gw:done:${wallet.toLowerCase()}`,     // nonces below this are settled
  gwWho:            (root: string, date: string) => `gd:gw:who:${root.toLowerCase()}:${date}`, // CELO spent on one person
  gwBudget:         (date: string)    => `gd:gw:budget:${date}`,                   // millionths of a CELO spent
  gwJoin:           (date: string)    => `gd:gw:join:${date}`,                     // the part spent on first-time wallets
  gwStats:          (date: string)    => `gd:gw:stats:${date}`,
  gwIp:             (ip: string, slot: string) => `gd:gw:ip:${ip}:${slot}`,        // hashed address
  gwTry:            (sender: string, minute: string) => `gd:gw:try:${sender.toLowerCase()}:${minute}`,
  gwHeal:           (wallet: string)  => `gd:gw:heal:${wallet.toLowerCase()}`,
  comments:         (dropId: string)  => `comments:${dropId}`,
  campaign:         (id: string)      => `gd:campaign:${id}`,
  campaignsByOwner: (addr: string)    => `gd:campaigns:owner:${addr.toLowerCase()}`,
  campaignClaims:   (id: string)      => `gd:campaign:claims:${id}`,
  streak:           (address: string) => `gd:streak:${address.toLowerCase()}`,
  // Hunt streak rewards (lib/streakReward), written by scripts/pay-streak-week.mjs after each confirmed payment.
  streakPaid:       (week: number, root: string) => `gd:hs:paid:${week}:${root.toLowerCase()}`, // JSON StreakReward
  streakPaidG:      ()                => `gd:hs:paid:g`,                         // integer whole G$ paid (for G$ circulated)
  compPrize:        (race: string, root: string) => `gd:comp:prize:${race}:${root.toLowerCase()}`, // JSON CompPrize: a points race prize, paid
  compPrizeG:       ()                => `gd:comp:prize:g`,                      // integer whole G$ of points race prizes paid (for G$ circulated)
  privateDrop:      (token: string)   => `gd:privdrop:${token}`,
  velocity:         (address: string) => `gd:velocity:${address.toLowerCase()}`,
  // Riddle-locked drops
  riddle:           (dropId: string)  => `gd:riddle:${dropId}`,
  // Pending riddle held under a client token between "store" (signed, pre-drop)
  // and "bind" (token → dropId, post-drop). Short-lived; bound within seconds.
  riddleToken:      (token: string)   => `gd:riddle:token:${token}`,
  riddleLock:       (dropId: string)  => `gd:riddle:lock:${dropId}`,
  riddleTries:      (dropId: string, address: string) =>
    `gd:riddle:tries:${dropId}:${address.toLowerCase()}`,
  // GoodSpots — merchants that accept G$ at a physical location
  spot:             (id: string)      => `gd:spot:${id}`,
  spotsAll:         ()                => `gd:spots:all`,
  spotsByOwner:     (addr: string)    => `gd:spots:owner:${addr.toLowerCase()}`,
  spotPayments:     (id: string)      => `gd:spot:payments:${id}`,              // List: verified payments, newest first (capped)
  spotPayStats:     (id: string)      => `gd:spot:paystats:${id}`,              // Hash: count, milli (G$ × 1000) — running totals
  spotPayTx:        (tx: string)      => `gd:spot:paytx:${tx.toLowerCase()}`,   // NX marker: tx already recorded (→ spotId)
  spotPaySync:      (id: string)      => `gd:spot:paysync:${id}`,               // NX throttle: chain sync at most every few seconds
  spotPaySyncBlock: (id: string)      => `gd:spot:paysyncblk:${id}`,            // last block the till synced up to
  spotPayer:        (addr: string)    => `gd:spot:payer:${addr.toLowerCase()}`,  // ZSet "spotId|day" -> last paid (s): where a wallet paid, for badges
  spotPayerReady:   ()                => `gd:spot:payer:ready`,                 // marker: payer index backfilled from every shop's payments
  spotPayerLock:    ()                => `gd:spot:payer:lock`,                  // NX lock while backfilling
  spotsByStatus:    (status: string)  => `gd:spots:status:${status}`,           // ZSet id → createdAt, one per lifecycle status
  spotsIndexReady:  ()                => `gd:spots:status:ready`,               // marker: status indexes backfilled from spotsAll
  spotsIndexLock:   ()                => `gd:spots:status:lock`,                // NX lock while backfilling
  spotLock:         (id: string)      => `gd:spot:lock:${id}`,                  // NX lock around a read-modify-write
  spotRegisterRl:   (ip: string)      => `gd:spots:regrl:${ip}`,                // per-IP registrations per day (TTL'd)

  // ── December season forms (lib/seasonForms) ──
  seasonFeedback:   (kind: string)    => `gd:season:dec26:fb:${kind}`,          // Hash person → FeedbackEntry
  seasonContentMine: (person: string) => `gd:season:dec26:content:p:${person}`, // List of ContentEntry JSON, oldest first
  seasonContentPeople: ()             => `gd:season:dec26:content:people`,      // Set of people who entered
  seasonContentCounts: ()             => `gd:season:dec26:content:counts`,      // Hash "person:category" → entries (HINCRBY)
  seasonContentUrls: ()               => `gd:season:dec26:content:urls`,        // Set of entered post links

  // ── Wallet sessions + one-time signatures (lib/walletSession, lib/walletSig) ──
  walletSession:    (tokenHash: string) => `gd:wsess:${tokenHash}`,             // → lowercase address (TTL'd)
  sigUsed:          (sigHash: string)   => `gd:sig:${sigHash}`,                 // NX marker: signature already used (TTL'd)

  // ── Merchant task-locked drops (Phase 3) ──────────────────────────────────
  // A task drop is [T:spotId] on-chain; the task text lives here. The hunter mints
  // a single-use QR nonce; the merchant (spot owner) scans + approves it, which
  // writes a short-lived approval that /api/claim-proof requires before signing.
  taskDrop:          (dropId: string)              => `gd:task:drop:${dropId}`,           // { spotId, task, createdAt }
  taskQr:            (nonce: string)               => `gd:task:qr:${nonce}`,              // { dropId, root, spotId } · single-use · TTL 300s
  taskQrCooldown:    (root: string)                => `gd:task:qrcd:${root.toLowerCase()}`, // anti-spam on nonce minting
  taskQrMine:        (dropId: string, root: string) => `gd:task:qrmine:${dropId}:${root.toLowerCase()}`, // a hunter's live nonce for a reward · TTL = QR
  scannerSession:    (tokenHash: string)           => `gd:task:scan:${tokenHash}`,         // shop scanner unlock → owner address · TTL 12h
  taskCode:          (code: string)                => `gd:task:code:${code}`,              // 6-digit spoken/typed code → nonce · TTL = QR
  taskReserved:      (dropId: string)              => `gd:task:resv:${dropId}`,            // root a reward was approved for (one at a time)
  taskPeekRl:        (ip: string)                  => `gd:task:peekrl:${ip}`,              // per-IP code lookups per hour (TTL'd)
  taskApproval:      (dropId: string, root: string) => `gd:task:appr:${dropId}:${root.toLowerCase()}`, // TTL 10m; claim-proof requires it
  taskApprovalsDaily:(spotId: string, date: string) => `gd:task:apprday:${spotId}:${date}`,           // per-merchant daily cap
  taskApprovalLog:   ()                            => `gd:task:log`,                       // audit list (moderation surface)
  taskDropsBySpot:   (spotId: string)              => `gd:task:byspot:${spotId}`,          // list of a spot's reward dropIds (newest first)
  // Admin-curated map landmarks
  landmark:         (id: string)      => `gd:landmark:${id}`,
  landmarksIndex:   ()                => `gd:landmarks:index`, // Set of ids (idempotent)
  // Ids a wallet has PENDING review — caps how many suggestions one human can queue
  landmarksPendingByWallet: (addr: string) => `gd:landmarks:pending:${addr.toLowerCase()}`,
  // Referrals — identity-root scoped (Sybil-proof, one referrer per person)
  referredBy:        (inviteeRoot: string)  => `gd:ref:by:${inviteeRoot.toLowerCase()}`,   // string: referrer root
  referralsOf:       (referrerRoot: string) => `gd:ref:of:${referrerRoot.toLowerCase()}`,  // Set of invitee roots
  referralLeaders:   ()                      => `gd:ref:leaders`,                           // Sorted set: root → count
  // Per-referrer zset of invitee roots → creditedAt (unix s). Lets the referral
  // competition window referrals by time; also the badge/expand source.
  referralCredited:  (referrerRoot: string) => `gd:ref:credited:${referrerRoot.toLowerCase()}`,
  // The referral ACCOUNT a wallet (or identity root) earns under, fixed the first
  // time it's credited. GoodDollar roots can change (a lapsed check, a re-link),
  // and keying by "whatever the root is today" split one person's referrals in
  // two. Bound once (SET NX), so everything they ever earn stays together.
  refAccount:        (addr: string)         => `gd:ref:acct:${addr.toLowerCase()}`,
  // Invites accepted (signed by the invitee) but not counted yet: they become a
  // referral once the invitee is verified and has claimed or hidden a drop.
  // JSON PendingInvite, keyed by the invitee's WALLET (that's who signed). TTL'd.
  refPending:        (invitee: string)      => `gd:ref:pend:${invitee.toLowerCase()}`,
  refPendingAll:     ()                      => `gd:ref:pending`,                           // zset invitee wallet → saved at (s): the sweep's work list
  refPendingOf:      (account: string)      => `gd:ref:pendof:${account.toLowerCase()}`,   // zset invitee wallet → saved at (s): "on the way" for the referrer
  refSettleLock:     (invitee: string)      => `gd:ref:lock:${invitee.toLowerCase()}`,     // NX, few seconds: one settle per invitee at a time
  refRateLimit:      (bucket: string, ip: string) => `gd:ref:rl:${bucket}:${ip}`,          // per-IP counters (TTL'd)
  refSweepLock:      ()                      => `gd:ref:sweep:lock`,                        // NX: one sweep at a time

  // ── Drop competition (reach) ──────────────────────────────────────────────
  compConfig:        ()                      => `gd:comp:config`,                  // JSON CompConfig (admin-editable)
  refCompConfig:     ()                      => `gd:comp:ref:config`,              // JSON RefCompConfig (admin-editable)
  // Set of roots with ≥1 in-window referral, SCOPED PER COMPETITION so a new season
  // never inherits the previous one's participants.
  compReferrers:     (id: string)            => `gd:comp:referrers:${id}`,
  compVerifiedSeen:  (id: string)            => `gd:comp:vseen:${id}`,             // Set of roots ever seen GoodDollar-verified this competition — keeps points from vanishing when a 3-day/6-month verification lapses
  // The wallet a winner's prize is paid to — their CURRENT GoodDrops wallet (the
  // address their invite link was generated from), refreshed on each referral.
  compPayoutWallet:  (referrerRoot: string)  => `gd:comp:wallet:${referrerRoot.toLowerCase()}`,

  // ── Referral-competition payouts (automatic, continuous) ───────────────────
  // Scoped by competition id so a new season starts from a clean slate and can
  // never be paid against the previous season's ledger.
  refPayoutLock:     ()                      => `gd:comp:ref:payout:lock`,            // NX lock: one sweep at a time
  refPaid:           (id: string, root: string) => `gd:comp:ref:paid:${id}:${root.toLowerCase()}`, // string wei, cumulative
  refPaidSlots:      (id: string)            => `gd:comp:ref:slots:${id}`,            // Set of "referrer|invitee" already PAID
  refPotSpent:       (id: string)            => `gd:comp:ref:spent:${id}`,            // string wei, total paid out
  refPayoutLog:      (id: string)            => `gd:comp:ref:payout:log:${id}`,       // List: bounded audit trail
  // First-drop bonus: 200 G$ for a verified person's first drop (lib/firstDrop).
  firstDrop:         (root: string)          => `gd:fd:root:${root.toLowerCase()}`,   // JSON FirstDropRecord, one per person (SET NX)
  firstDropOwed:     ()                      => `gd:fd:owed`,                          // ZSET root → registered at (sec): waiting to be paid
  firstDropPaidG:    ()                      => `gd:fd:paid:g`,                        // integer whole G$ sent (for G$ circulated)
  // Invite bonus: a sponsored G$ welcome for each new person who joins through an
  // invite (lib/inviteBonus). Scoped by competition id so each run starts clean.
  ibConfig:          ()                      => `gd:comp:ib:config`,                   // JSON InviteBonusConfig (admin-editable)
  ibRecord:          (id: string, root: string) => `gd:ib:rec:${id}:${root.toLowerCase()}`, // JSON InviteBonusRecord, one per invitee (SET NX)
  ibUsed:            (id: string)            => `gd:ib:used:${id}`,                    // integer: bonuses taken from the pot (INCR, never above the slots)
  ibOwed:            (id: string)            => `gd:ib:owed:${id}`,                    // ZSET invitee root -> earned at (sec): waiting to be paid
  ibPaidG:           (id: string)            => `gd:ib:paid:g:${id}`,                  // integer whole G$ sent (for G$ circulated)
  // Welcome chest: a private drop the reward wallet hides near a new verified player (lib/welcome).
  welcome:           (root: string)          => `gd:wc:root:${root.toLowerCase()}`,   // JSON WelcomeRecord, one per person
  welcomeDrop:       (dropId: string)        => `gd:wc:drop:${dropId}`,               // JSON WelcomeDropRecord: who may claim it, and where it is
  welcomeLock:       (root: string)          => `gd:wc:lock:${root.toLowerCase()}`,   // NX, short: one chest request per person at a time
  welcomeDay:        (day: string)           => `gd:wc:day:${day}`,                   // integer: chests hidden that WAT day (daily cap)
  welcomeLive:       ()                      => `gd:wc:live`,                         // ZSET dropId → expiry: chests to reclaim once they run out
  welcomeIssuedG:    ()                      => `gd:wc:issued:g`,                     // integer whole G$ hidden in chests, net of reclaims (budget)
  welcomeConfig:     ()                      => `gd:wc:config`,                       // JSON Partial<WelcomeConfig> (admin overrides)
  // Withdrawals paused by an admin (e.g. GoodCash upgrading): "1" while paused.
  cashOutPaused:     ()                      => `gd:cashout:paused`,
  // Drop reports & moderation
  dropReport:        (dropId: string, reporter: string) =>
    `gd:report:${dropId}:${reporter.toLowerCase()}`,     // one report JSON per reporter+drop
  dropReporters:     (dropId: string) => `gd:reports:drop:${dropId}`,  // Set of reporter addrs
  reportedDropsIndex:()               => `gd:reports:index`,           // Set of reported dropIds
  hiddenDrops:       ()               => `gd:drops:hidden`,            // Set of admin-hidden dropIds

  // ── Events (see lib/events.ts) ─────────────────────────────────────────────
  event:             (id: string)     => `gd:event:${id}`,                  // JSON GdEvent
  eventsAll:         ()               => `gd:events:all`,                   // ZSet id → createdAt (admin list)
  eventsPublic:      ()               => `gd:events:public`,                // ZSet id → startsAt (approved only)
  eventsReview:      ()               => `gd:events:review`,                // Set of ids awaiting review (new or edited)
  eventsByHost:      (addr: string)   => `gd:events:host:${addr.toLowerCase()}`, // Set of ids a wallet organizes/co-hosts
  eventInterested:   (id: string)     => `gd:event:interested:${id}`,       // Set of addresses who tapped "Remind me"
  eventReminded:     (id: string)     => `gd:event:reminded:${id}`,         // NX marker: start reminder sent (TTL'd)
  eventInterestRl:   (ip: string)     => `gd:event:rl:${ip}`,               // per-IP counter for Remind me (TTL'd)
  eventCreateRl:     (addr: string)   => `gd:event:createrl:${addr.toLowerCase()}`, // per-organizer submit counter (TTL'd)
  eventSigUsed:      (sigHash: string) => `gd:event:sig:${sigHash}`,        // NX marker: signature already used (TTL'd)
  eventsTrusted:     ()               => `gd:events:trusted`,               // Set of partner host addresses (skip review)
  // ZSet dropId → unix s a claim proof was signed, per person (identity root) per
  // event. Enforces the host's per-person limit; unused proofs are pruned.
  eventFound:        (id: string, root: string) => `gd:event:found:${id}:${root.toLowerCase()}`,
  // Valora (lib/valoraStore): wallet → first / last seen (s), and daily connection counters.
  valoraFirst:       (via: string)    => `gd:valora:first:${via}`,
  valoraLast:        (via: string)    => `gd:valora:last:${via}`,
  valoraSteps:       (day: string)    => `gd:valora:steps:${day}`,
  // Partners (lib/partnerStore): "<partner>:<via>:<wallet>" → first / last seen (s), and
  // daily sign-in counters ("<partner>:<step>"). One key each, so a report is 2 + 7 reads.
  partnerFirst:      ()               => `gd:partner:first`,
  partnerLast:       ()               => `gd:partner:last`,
  partnerSteps:      (day: string)    => `gd:partner:steps:${day}`,
  // NX cooldown: one Flow State voter claim in flight per wallet.
  flowClaimRl:       (address: string) => `gd:flow:claim:${address.toLowerCase()}`,
  // Wrapped (lib/wrapped/load): a person's year, its Claude-written words, and a daily cap on writing them.
  wrappedStats:      (year: number, root: string) => `gd:wrapped:${year}:stats:${root.toLowerCase()}`,
  wrappedWords:      (year: number, root: string) => `gd:wrapped:${year}:words:${root.toLowerCase()}`,
  wrappedWritten:    (day: string)    => `gd:wrapped:written:${day}`,
  // Wrapped reach (lib/wrapped/track): opens, who opened their own, who reached the end,
  // shares, opens per day, and one rating per wallet.
  wrappedCount:      (year: number)   => `gd:wrapped:${year}:count`,
  wrappedOpeners:    (year: number)   => `gd:wrapped:${year}:openers`,
  wrappedFinishers:  (year: number)   => `gd:wrapped:${year}:finishers`,
  wrappedDays:       (year: number)   => `gd:wrapped:${year}:days`,
  wrappedFeedback:   (year: number)   => `gd:wrapped:${year}:feedback`,
};
