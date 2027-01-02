# GoodDrops — New Features

## 0. Growth engine — referrals, named drops, and viral shares

**The problem it solves.** A treasure hunt is worthless without local density: at a
small user base, ~a third of drops expire *never found* because they land where no
hunter is. Growth and density are the whole game — so this is the first thing.

**Referral system (Sybil-proof).** Every hunter has a personal invite link
(`/?ref=<wallet>`). A newcomer who arrives through it gets a one-tap **"You were
invited — accept"** prompt once they verify; accepting credits the referrer. It's
all keyed to the **GoodDollar identity root**, so alts of the same person can't
farm invites, you can't refer yourself, a referred person counts once across all
their wallets, and only *verified humans* count. Referrers see their count and a
playful **recruiter tier** (Recruiter → Connector → Ringleader → Kingpin) on their
profile, plus a recruiter leaderboard.

**Every share recruits.** Referral codes are now baked into the drop tweet, the
claim card, and the hunter card — so *any* share is also an invite link. The
capture works from any landing page (a drop link, a hunter card, the homepage).

**Named, recognisable drops.** Drop tweets now lead with the **nearest landmark**
("I just hid 200 G$ near Colab Campus") instead of a raw geocode — locals
recognise it, and it reinforces the landmark ecosystem. Drops now also **require a
username** (single, chain, and batch creators) — no anonymous G$ on the map, so
hunters always know who hid it and can follow the dropper.

**Why it matters.** This turns the app's existing surfaces (shares, claims,
profiles) into a compounding growth loop without introducing any treasury: rewards
are *status* for now; monetary referral bonuses can come later via a
sponsor-funded campaign. It's the flywheel that makes every other feature matter.

---



A running log of the features shipped in this cycle and, more importantly, *why*
each one matters. GoodDrops is a GPS treasure hunt where people hide and find
real G$ (GoodDollar UBI). Everything below is in service of one goal: make it
effortless, fair, and trustworthy for real humans to drop and hunt money in the
physical world.

---

## 1. Map Landmarks — an admin-curated "skeleton" for the map

**What it is.** Admins can name real places directly on the map (campuses,
markets, junctions, estates, places of worship, parks, transport hubs…). You
move the map so the centre crosshair (📍) sits on the spot, tap **Place here**,
give it a name and category, and sign — no gas, no transaction. The label then
appears for everyone, zoom-gated so the map never turns into clutter.

**Why it matters.** The base map tiles leave huge areas blank in exactly the
neighbourhoods GoodDrops is growing in (e.g. Barnawa, Narayi, NAFDAC Road in
Kaduna). A drop hint like "behind the blue kiosk near the junction" is useless if
the hunter can't find the junction. Landmarks give the map a shared vocabulary of
real, local orientation anchors — so hints make sense and hunts actually succeed.
A hunt that ends in "I couldn't find it" is a lost user; landmarks are how we
prevent that.

**Design decisions that protect UX:**
- **Center-crosshair placement, not tap-to-drop.** On a tilted/3D map a tiny
  finger drag registers as a pan, not a click, so "tap the exact pixel" fails
  constantly. Lining a fixed crosshair up with the spot is precise and works
  every time.
- **Zoom-gated + viewport-culled rendering.** Labels only appear once you're
  zoomed in enough to need them, and only for what's on screen — the map stays
  fast and readable.
- **Signature, not gas.** Naming a place costs nothing and takes a second. The
  signature still proves who did it, server-side.
- **Tap-to-edit, right on the map.** For admins, place labels are tappable (a
  subtle ✎ marks them as editable) — tap one to rename it, re-categorise it,
  add/adjust a note, hide it, or delete it, all from a single inline sheet
  without leaving the map. Fixing a typo is now a two-second job at the exact
  spot you see it, instead of hunting for the record in a separate admin list.
  For hunters the labels stay non-interactive so they can never swallow a tap
  meant for a nearby drop. Admins can also **📍 Preview on map** any place (or
  pending suggestion) straight from the Places/Suggestions lists — it opens the
  map, flies to the spot, and drops a brief highlight, so you can eyeball a
  location before approving or editing it.

---

## 2. Crowdsourced Suggestions — the community helps build the map

**What it is.** Any **verified** hunter (not just admins) can now suggest a
place. Same crosshair flow, but instead of going live instantly it enters an
**admin review queue** as a *pending* suggestion. Admins approve it onto the map
or reject it. Pending suggestions never appear on the public map until approved.

**Why it matters.** Two admins can't map a whole city. The people who live in a
neighbourhood know it better than anyone — where the real landmarks are, what
locals actually call them. Crowdsourcing turns every hunter into a contributor,
so the map gets richer the more the community uses it. That's a compounding
advantage: better map → better hunts → more users → more suggestions.

**How we keep it clean (no spam, no abuse):**
- **Verified humans only.** Suggestions require a GoodDollar face-verified
  identity. This piggybacks on GoodDollar's Sybil resistance — one real person,
  not a thousand bots.
- **The server decides status, never the client.** A suggester's request is
  *always* stored as pending; only an admin's signature can create or approve a
  live landmark. You can't "suggest" something straight onto the map.
- **Per-person flood cap.** Each human can have only a bounded number of
  suggestions awaiting review at once, so no one can bury the queue.
- **No hijacking existing places.** Because the record id is generated on the
  client, we explicitly block a non-admin from overwriting a live landmark (or
  someone else's suggestion) by guessing its id — a suggester can only create a
  new place or re-edit their own pending one.
- **Quota frees on decision.** Approving or rejecting a suggestion releases the
  suggester's queue slot automatically.
- **Only places you're at.** A suggestion must be within 2 km of where the
  player is when they send it, so nobody names places they half remember from
  elsewhere. The map's opening spot (20, 0 in the Sahara) is refused for
  everyone: it is where a pin lands before the map has found you, and it put
  places like "FUTMINNA" in the desert.
- **Names other players can use.** Names that could be anywhere ("Main gate",
  "School"), someone's home ("Home") or say nothing ("Zaaaa", "Self", plus
  codes) are caught as they type, with a plain hint, and refused by the server
  (`lib/landmarkNames.ts`).

**Asking for a clearer name.** Some names can't be caught by rule, like a
person's name. An admin flags the place in Admin > Places ("Ask the person who
added it for a clearer name"). The player who added it then sees a quiet card at
the foot of the map, at most every few days, never during a hunt or with another
card up. It opens a step-by-step sheet: one place per step, a small map of the
spot, nearby place names to tap, and Skip / Later / "It's not a real place" on
every step. If the name they pick is a place already on the map right there,
their copy is removed instead of making a duplicate. Saving rides the 30-day
wallet session, so it's at most one wallet confirmation for all of them
(`components/places/`, `POST /api/landmarks/[id]/fix`).

---

## 2b. Landmarks in the Clue — hints hunters can actually follow

**What it is.** When you drop G$ and pick the spot, the drop form now shows the
**landmarks nearest that exact point** as one-tap chips. Tap "🎓 Colab Campus"
and it folds a clean "Near Colab Campus — …" into your clue. It works in the
single-drop flow and per-stop in the Hunt Chain builder, only offers places
within ~500 m, won't add the same place twice, and never overruns the on-chain
hint length.

**Why it matters.** GPS alone only gets a hunter within ~60 m — the clue does the
last leg. But a clue is only useful if it names something the hunter recognises,
and off-the-shelf map tiles are blank in the neighbourhoods GoodDrops is growing
in. This closes the loop on the Landmarks feature: the places admins and the
community add to the map become the shared vocabulary that drop hints are written
in. Better clue → the drop actually gets found → the dropper's money reaches a
real person. It also nudges every dropper toward good hints without making them
think.

---

## 2c. Drop Reporting & Moderation — keeping the map trustworthy

**What it is.** Every drop's sheet now has a discreet **"⚐ Report this drop"**
action. A verified hunter can flag it as *not there / can't find it*, *scam or
misleading*, *offensive*, *spam*, or *other*, with an optional note. Reports feed
a new **Reports** tab in the admin dashboard (with its own live count badge),
where an admin can:

- **Hide the drop from the map** — it vanishes for everyone, app-wide, instantly.
- **Un-hide** it if the report was wrong.
- **Dismiss** the report if the drop is fine.

**Why it matters.** A drop is on-chain and permissionless — anyone can create one,
and it can't be deleted from the blockchain. Without a moderation lever, one
scam or offensive drop is visible to every user with no recourse, and in a *money*
app that poisons trust fast. Hiding is the right tool: the app controls what its
map shows, so an admin can pull a bad drop out of everyone's view in one tap even
though the chain keeps its immutable record. Gating reports to **verified humans**
(the same GoodDollar Sybil resistance used elsewhere) stops the report queue from
being weaponised by bots. Admin actions are protected by the existing admin
session — no extra friction, no wallet popups.

---

## 2d. "Drop Near You" Alerts — bring hunters back in the moment

**What it is.** Hunters who turn on notifications can now be **pinged the moment a
drop appears near them**. With permission, the app shares a *coarse* location
(rounded to ~110 m — never a precise fix) only while notifications are on. When a
new public drop is created within ~2 km, nearby opted-in hunters get a "💰 New
drop near you!" push. It's throttled hard (at most one nearby ping every 20
minutes per person), capped in fan-out, skips the dropper themselves, and never
broadcasts private drops.

**Why it matters.** Treasure hunting is about *right place, right time*. Before
this, a drop could sit unclaimed a block away from someone who would have loved
it, because they had no idea it existed. Proximity alerts turn latent drops into
found ones — more claims, more "whoa, there's free money near me" moments, more
reasons to keep the app installed. The privacy design (coarse location, tied to
notification consent, easy to switch off) makes it something users are
comfortable saying yes to.

*Requires the drop-created webhook to carry the drop's coordinates; it no-ops
safely if they're ever absent.*

---

## 2e. Re-verify Reminders — don't let verified humans fall off the cliff

**What it is.** GoodDollar verification runs on a repeating ladder — a fresh
verifier is only whitelisted for **3 days** before they must re-authenticate, and
even the long rung eventually lapses. A scheduled job now scans push subscribers a
rotating batch at a time and sends a **re-verify nudge** to anyone whose
verification just lapsed, or is about to (last day of the 3-day rung, last few
days of the long one). Each person is reminded at most once every few days, so
it's a nudge, never nagging.

**Why it matters.** A verified human is GoodDrops' most valuable user — they can
claim, drop, suggest places, and report. When their window quietly elapses,
`getWhitelistedRoot` goes to zero and the app treats them as if they never
verified — they hit a wall mid-hunt with no warning. Catching them *before* the
cliff (or immediately after) with a one-tap path back keeps hard-won verified
users active instead of silently churning. It reuses the exact ladder logic the
app already uses on-screen, so the timing is always right.

*Runs on a scheduler (Vercel Cron, daily on Hobby) and needs a `CRON_SECRET`; the
endpoint fails closed if it isn't configured.*

---

## 3. Robust Admin Dashboard — a real console with a sidebar

**What it is.** The admin area is now a proper dashboard with a persistent
navigation sidebar (a horizontal tab strip on mobile):

- **Overview** — seed drops, set the max drop limit.
- **Suggestions** — review the crowdsourced landmark queue, with a live count
  badge so you can see at a glance how many places are waiting.
- **Reports** — triage hunter-flagged drops (hide / un-hide / dismiss), also with
  a live count badge.
- **Places** — manage every live landmark (search, edit, hide/show, delete, and
  **📍 Preview on map** to jump straight to a place).
- **Analytics** — usage and activity.
- **Health** — an at-a-glance status board (see §11) of every integration —
  Redis, subgraph, push, the webhook/cron secrets — plus live counts.

**Why it matters.** As GoodDrops grows, admin work grows with it. A single
scrolling page doesn't scale. The sidebar makes the moderation surface obvious
and one tap away, and the **badge on Suggestions** means new community
contributions never get silently ignored — the thing the whole crowdsourcing
loop depends on. Reviewing is fast: approve, tidy-up-then-approve, or reject, all
with a "verify on map" link so an admin can sanity-check the real location before
it goes live. It's fully mobile responsive because admins are often out in the
field, on a phone, not at a desk.

---

## 4. Identity-Scoped Profiles & Anti-Cheat Leaderboard

**What it is.** Usernames, stats, streaks, and leaderboard standing are keyed to a
person's **GoodDollar identity root**, not to a single wallet address. All of a
verified human's linked wallets share one identity.

**Why it matters.** Two payoffs at once:
1. **Continuity.** A user who migrated from an old (Focus-Pet) wallet to a new
   GoodDrops wallet keeps their identity — the leaderboard shows their current
   GoodDrops address/username, not a stale wallet they've moved on from.
2. **Fairness.** Someone hunting across several linked wallets appears **once**,
   not many times. That closes an obvious leaderboard-farming loophole and keeps
   the rankings meaningful — which is the entire point of having a leaderboard.

It works automatically. Existing and already-migrated users are covered without
doing anything.

---

## 5. Safer, Clearer Dropping

**What it is.** A cluster of guardrails and UX fixes around creating drops:

- **Min/max amount validation** on single, chain, and batch drop creators, read
  live from the contract — you can't accidentally attempt an invalid drop.
- **Max single drop raised to 10,000 G$**, with an owner-only control in the
  admin Overview to change the on-chain limit; the drop form reflects it
  automatically.
- **Expiry clamping** so a drop can't be rejected for an out-of-range expiry.
- **No more silent "nothing happens."** A prior bug left the form stuck after a
  riddle drop; creating drops now always responds.

**Why it matters.** The moment a drop fails or the button does nothing, the
dropper assumes the app is broken and stops. These are the failures that quietly
kill trust in a money app. Catching bad input *before* the transaction, with a
clear message, turns a dead-end into a one-line fix the user can act on.

---

## 6. Better Claiming UX

**What it is.** When a drop has already been claimed by someone else (or is
otherwise gone), the claim sheet no longer offers a pointless "Try again" button.
It clearly says the drop is gone and gives a single **← Back to the map** action.
Loading states gate the buttons so nobody double-taps into an error.

**Why it matters.** Treasure hunts are competitive — you *will* sometimes arrive
second. "Try again" on something that can never succeed is a frustrating lie. An
honest, calm dead-end that points you back to the next hunt respects the user and
keeps them playing.

---

## 7. Migration Reliability (Focus-Pet → GoodDrops)

**What it is.** The companion migrate app moves ~700 face-verified users onto
GoodDrops wallets. Two blocking bugs were fixed:

- **Correct network.** The migration now runs on the right (mainnet) Web3Auth
  configuration, matching where these identities actually live.
- **Gas estimation on the G$ sweep.** The sweep transaction now estimates gas
  explicitly with a safety margin instead of failing with "intrinsic gas too
  low".

**Why it matters.** These are real, already-verified humans — the most valuable
users GoodDrops can onboard. Every migration failure is a person who did the hard
part (face verification) and then hit a wall. Making migration reliable is
directly making the user base bigger and higher-quality.

---

## 8. Discoverability (SEO)

**What it is.** Proper metadata, canonical domain, sitemap, robots, and
structured data so `gooddrops.xyz` is understood and surfaced by search engines
and link unfurls.

**Why it matters.** A location-based money app grows by word of mouth and shared
links. If a shared GoodDrops link looks broken or a search turns up nothing, that
growth leaks away. Good SEO is table stakes for being taken seriously.

---

### The through-line

Every feature here reduces one of a few core frictions:

- **"I can't find it."** → Landmarks + crowdsourcing give the map real places, and
  landmark-anchored clues point hunters at the exact spot.
- **"Is this fair / real / safe?"** → Identity-scoped anti-cheat, verified-only
  suggestions and reports, and one-tap moderation keep the map honest.
- **"Nothing's happening near me."** → Proximity alerts surface drops in the
  moment; re-verify reminders keep verified humans from silently churning.
- **"It's broken."** → Drop/claim/migration fixes remove the dead-ends that make
  a money app feel untrustworthy.

Get those right and GoodDrops is something people actually want to use — and tell
their neighbours about.

---

## 9. Product Analytics (Vercel Analytics)

**What it is.** `@vercel/analytics` is mounted app-wide, capturing page views and
Web Vitals with zero PII and no cookie banner.

**Why it matters.** You can't improve what you can't see. Knowing which pages
hunters actually land on, where they drop off, and how fast the app feels turns
"I think" into "I know" — so the next round of work targets what real usage shows,
not guesses. It auto-collects once deployed on Vercel; nothing to configure.

---

## 10. Webhook Hardening & Tests

**What it is.** The drop webhook (`/api/push/webhook`) — which powers claim
notifications and the new "drop near you" broadcast — now understands **both** the
generic event shape *and* Goldsky's real Mirror/entity-diff shape
(`{ op: "INSERT" | "UPDATE", data: { new, old } }`), deriving *created* vs
*claimed* from the row's status transition. It also ignores events older than 15
minutes, so a subgraph re-index or Mirror bootstrap can never blast stale pings.
When `GOLDSKY_WEBHOOK_SECRET` is set, the endpoint **verifies the
`goldsky-webhook-secret` header** and rejects anything else — so nobody can forge
drop events to trigger spam pushes. The normalisation is a pure module
(`lib/webhookNormalize.ts`) covered by unit tests, alongside tests for the
report/landmark **signature auth round-trips** (client signs → server recovers the
exact signer), the admin allowlist, and the input validators.

**Why it matters.** Notifications that fire on the wrong payload shape — or spam
users during a re-index — erode trust fast in a money app. Matching the actual
webhook format and guarding replay makes the alerts dependable. The tests lock in
the security-critical bits (a report can't be replayed for a different drop, a
non-admin can't pass the allowlist) so future changes can't quietly break them.
Run them with `npm test`.

---

## 11. Admin Health Dashboard

**What it is.** A **Health** tab (`/admin/health`) that shows, at a glance, the
status of every external dependency the app relies on — Redis (with a live ping),
the subgraph (its indexed block against the chain's latest block, flagged
**Stalled** with minutes behind when it falls more than ~5 minutes back, plus the
server's drop-mirror size), web-push/VAPID, and each secret
(internal notify, Goldsky webhook, cron) — each flagged OK / Warn / Error / Off,
plus live counts (push subscribers, hunters sharing location, reported/hidden
drops, landmarks). It's admin-cookie gated and never exposes secret values.

**Why it matters.** These new features lean on services that live *outside* the
codebase — a webhook you configure in Goldsky, env vars you set in Vercel, a cron
that only fires when its secret is present. When something isn't wired, the
symptom is silent (a push that just never arrives), which is miserable to debug.
The Health tab turns "is it actually working?" into a five-second glance, so
misconfiguration is caught immediately instead of via a confused user. It's also
your post-deploy smoke test.

---

## 12. Presence Foundation — provable claims + the gas faucet (Phase 0)

**What it is.** The groundwork that turns a GoodDrops claim into *cryptographic
proof a real human was physically somewhere* — and removes the #1 support
killer (users with zero CELO who can't pay gas):

- **Anti-spoof, three modes** (`ANTISPOOF_MODE`: off / **shadow** / enforce).
  Every claim is checked for VPN/datacenter IPs and IP-vs-GPS distance (hard
  block >1500 km; soft-log >400 km — mobile-carrier IPs wander, so false
  positives are treated as the real enemy), plus optional GPS accuracy/fix-age
  signals. **Shadow mode logs suspicious claims to `/admin/health` without
  blocking** — run it a few days, review the flags, then flip to enforce.
- **Velocity by identity root.** The impossible-travel check was keyed per
  wallet, so switching linked wallets reset the speed limit. Now all of a
  person's wallets share one movement history.
- **Presence ledger.** Every signed proof appends to an identity-scoped,
  privacy-coarsened (~110 m) ledger — the substrate badges, sets, and a future
  presence API are built on.
- **Gas top-up faucet** (`/api/gas-topup` + a silent app-wide client). Verified
  hunters low on CELO are topped up (0.5 CELO ≈ hundreds of transactions)
  *before* they ever see "insufficient funds". Guarded by **seven independent
  anti-drain gates**: verified-humans only · on-chain balance check (can't
  accumulate) · 72 h cooldown per identity root · 3 per person per 30 days ·
  a global daily circuit breaker (worst-case drain = one day's budget) ·
  per-IP caps · atomic per-person locks with fail-closed counters. Every payout
  is audit-logged; the faucet balance and daily count live on `/admin/health`.

**Why it matters.** "Proof of presence" is GoodDrops' deepest asset — stronger
than POAP, because a claim requires a *face-verified unique human*, *physically
in range*, with *money moving on-chain*. That's only true if spoofing is caught
and if claiming never dies on a $0.001 gas fee. This phase makes both real.

---

## 13. Presence Badges & Collections (Phase 1)

**What it is.** A full status layer earned from GPS-verified claims:

- **Badge wall** on every hunter profile: earned badges with **rarity counts**
  ("held by 12 humans"), locked badges greyed out with how to get them, and
  **collection (set) progress bars** ("Devconnect Explorer — 3/5").
- **11 built-in badges** that absorb the old achievements one-for-one (First
  Hunt, Drop Maker, Speed Demon, Whale, Legend, Collector, Pioneer) plus new
  ladder rungs (Serial Hunter 10, Hunt Machine 50, Money Magnet 1 000 G$,
  On Fire 7-day streak). One system — nobody loses status.
- **Admin badge builder** (`/admin/badges`): create event/venue badges with
  rules like *claimed one of these specific drops*, *claimed near a location*,
  *N claims in a campaign* — and group badges into **sets** (the
  "collect 5 special drops at Devconnect" product). They award automatically.
- **Celebration**: claiming a drop fires a "🏅 Badge unlocked" banner the
  moment a new badge (or set piece) is earned.

**Why it matters — and the design choice that makes it work.** Badges are
evaluated **lazily from the on-chain record (identity-scoped)**, not in the
claim hot-path. So the whole history counts: at launch every existing hunter's
wall lights up with everything they've already earned. It also means evaluation
can never slow or break a claim, the engine is a pure unit-tested function, and
badges are **append-only** — once earned, never revoked. This is the retention
layer (a reason to hunt one more drop) and the event product (sponsor a set,
attendees collect it) in one.

**On-chain, free, soulbound (Phase 2, shipped).** Every earned badge can be
minted on-chain with one tap via a **"⛓ mint free"** button on your own badge
wall. The `GoodDropsBadges` contract (UUPS, soulbound per ERC-5192) lives on
Celo; the server signs the mint authorization **only for badges the person
actually earned** (replay-proof: the digest binds chain id + contract + wallet +
badge + deadline), and a **relayer pays the gas** — so it costs the hunter
nothing. Minted badges show a ⛓ chip linking to Celoscan, carry branded on-chain
art + metadata (served from the app), and can never be transferred (bought) —
only earned or burned. Anti-drain mirrors the gas faucet (each badge one-time,
plus global + per-IP daily caps). `/admin/health` verifies the signer matches
the on-chain `badgeSigner`.

---

## 14. Treasure Chests & Avatars — the map that feels like a game

**What it is.** Drops are no longer flat numbered circles — they're **treasure
chests** whose material, size, and shine escalate with value: a common drop is a
small iron-banded wooden chest, an uncommon one gets bronze, a rare one is a
blue-steel chest with a gem and a glowing pulse, and a **legendary is a big
gold chest with gems and an animated shine sweep** you can spot from across the
map. Special drops layer badges on the chest (⚡ flash, 🔗 chain, ⭐ campaign,
🧩 riddle), and a cluster of drops renders as a 💰 hoard with a count. Drop
markers are crisp inline SVG, so they stay sharp at any zoom.

People have **avatars** too (since Nov 2026, the explorer set: see section 27),
shown on the profile and leaderboard. On the profile the avatar
carries a **rank ring + badge that levels up** (🌟 → 🔥 → 👑 as claims grow), so
status is visible at a glance.

**Why it matters.** A treasure hunt should *look* like one. Numbered dots are a
spreadsheet; chests that get shinier with value make the map read instantly
("that gold one is loaded"), pull the eye toward the big prizes, and make the
whole thing feel like a game worth playing. Avatars + rank rings give people an
identity to build and show off — the status loop that keeps hunters coming back.

**Open-the-chest claim moment.** Claiming a drop now plays a cinematic: a gold
chest shakes, its lid flips open with a flash, coins burst out, and the amount
pops in — the dopamine beat a treasure hunt was missing.

**"Hunters nearby" urgency (safe).** A drop shows a **🔥 N hunters nearby** chip
derived from the coarse, opt-in location data — a *count only*, never who or
exactly where. This is the deliberately safe answer to the mentor's "show hunter
locations" idea: it creates real FOMO without ever exposing where an individual
is (which, in a real-money app, would be a stalking/robbery vector). Individual
hunter locations are **never** plotted on the map.

---

## 17. Cinematic landing — the first-impression moment

**What it is.** A new full-screen landing at `/` for first-time visitors: a deep
near-black canvas, molten-gold treasure motif, and editorial serif display type
(Fraunces) meeting Space Grotesk, with lime kept as the single electric accent on
the primary action. The hero states the promise ("Somewhere near you, there's
real *money* hidden.") over a drifting field of gold treasure chests and a
shimmering gold "vein," with pointer-parallax depth and a staggered de-blur
entrance. Below: a framed **map window** rendered from the product's own world
(dark contour/street map texture + glowing chests + a "you" pulse), a tight
**Drop → Hunt → Claim** sequence, a **live ticker of real recent claims**, and a
final gold CTA. Real numbers are woven in as a sentence (G$ found, claimed drops,
verified hunters), not a generic stat-card grid.

**Interaction & performance.** Motion follows Apple's fluid-UI principles —
springs, exponential ease-out, response on press (`:active` scale), and full
`prefers-reduced-motion` support. The landing is **gated**: returning players (a
connected wallet, or the `gd_entered` flag) flow straight to the map, so it only
greets true first-timers — and because the map mounts only after "Start hunting",
**MapLibre no longer loads until someone enters the app** (a real first-paint
win).

**Direction.** Built under the "premium treasure — cinematic" direction using the
installed design skills (Impeccable / Emil / Apple-design); verified against
Impeccable's craft floor and mechanical detector (clean).

**Deliverable 2 — in-app polish (in progress).** The premium system is being rolled
through the app surface by surface (styling only; all handlers/logic intact):
- **Accent system unified to GOLD** — lime is being retired app-wide. Gold is the
  single accent (actions, highlights, brand); a small green pulse marks "live".
  Done so far: top nav (now a dark-glass bar matching the landing), bottom nav,
  the floating map FABs, the live status pill, the cold-start card, and the
  Drop / Claim / Chain sheets + hunting mode.
- **Floating-control language** — soft layered shadows + dark glass replace the
  flat brutalist blocks on the map chrome.
- Remaining waves: map-marker/rarity colors and the other pages
  (leaderboard, my-drops, profile, merchant, sponsor) still carry lime and are
  the next sweep.

---

## 16. Identity-gated dropping — only verified humans hide G$

**What it is.** Creating a drop now requires GoodDollar face-verification, exactly
like claiming already did. All three creation surfaces enforce it — the single
**Drop G$** sheet, the **chain-hunt** builder, and the **batch/sponsor** creator:
an unverified (or lapsed) user sees a **🪪 Verify to drop** CTA that opens the
face-check flow instead of the drop button, and the submit handler fails closed
if the identity check hasn't passed. It uses the same rich status hook as the
claim gate, so it correctly distinguishes *never verified* → "Verify" from
*lapsed* → "Re-verify", and never false-blocks while the on-chain check is still
loading or if the RPC read fails (it offers a retry instead).

**Why it matters.** Dropping was the last unauthenticated action. Anyone could
spin up throwaway wallets and create drops, which (a) inflated the "unique humans"
analytics — droppers were only deduped by wallet, not identity — and (b) opened a
Sybil vector for gaming any future dropper rewards. Gating it makes every
participant a verified human, so the humans metric becomes honest and drop farms
are shut off at the source.

**Honest limitation (enforcement layer).** Drop creation is a *direct on-chain
call* (unlike claiming, which routes through the server's proof endpoint), so this
gate lives in the app — it stops every normal user through the UI, but a technical
user could still call `createDrop` on the contract directly. **Airtight
enforcement requires a contract upgrade** so `createDrop` checks the caller's
IdentityV4 root on-chain (the GoodDrops proxy is UUPS-upgradeable, so this is
possible without redeploying). Tracked as a follow-up.

---

## 15. Send G$ — a wallet, not just a scoreboard

**What it is.** The account modal now has a **Send G$** panel: type a GoodDrops
**username** or paste any **wallet address** (the recipient is shown as a card
before you send), enter an amount (quick amounts and a one-tap **Max**), and
transfer G$ straight from your balance. It's a plain ERC-20 `transfer` on the G$ token — **send-only** by
design (no receive/swap/buy surface to build, secure, or explain). Client-side
guards reject a malformed address, sending to yourself, zero/over-balance
amounts, and it surfaces a friendly "top up a little CELO for gas" message when
the wallet has no CELO. On success it waits for the receipt, checks it didn't
revert, shows a ✅ card with a Celoscan link, and nudges every balance instance
to refetch.

**Why it matters.** Hunters already hold G$ in-app and had no way to move it
without leaving for another wallet. Letting them send G$ to friends (tip a
finder, split a haul, seed a new hunter) closes the loop and makes GoodDrops feel
like a real wallet — money flows *out* through the same door it came in, which is
also how new users get their first G$ and first taste of the app.

---

### Configuration notes (for whoever deploys)

- **Nearby-drop alerts** rely on the on-chain webhook (Goldsky → `/api/push/webhook`)
  delivering each new drop's `lat`/`lng`. The handler now speaks Goldsky's Mirror
  format, but you must still have a Goldsky webhook *configured* to POST `Drop`
  entity changes to that path. The broadcast no-ops safely if coordinates are
  absent.
- **Re-verify reminders** run via Vercel Cron (`dapp/vercel.json`) and require a
  `CRON_SECRET` env var; the endpoint fails closed without it. Vercel automatically
  sends that secret as the cron request's `Authorization` header. Generate one with
  `openssl rand -hex 32`.
  - **Vercel Hobby only allows once-daily crons**, so the schedule is `0 9 * * *`
    (09:00 UTC daily). At the current subscriber count one daily run covers
    everyone; the run also rotates a cursor so a larger base is covered across
    days (well inside the 3-day reminder cooldown).
  - Want tighter timing (e.g. every 6h)? Either upgrade to Vercel Pro and change
    the schedule, or point an external free scheduler (cron-job.org, GitHub
    Actions, Upstash QStash) at `GET /api/cron/reverify` with the header
    `Authorization: Bearer <CRON_SECRET>`.
- See `dapp/.env.example` for the full, commented list of environment variables.
- Push features reuse the existing VAPID/web-push setup and Upstash Redis.
- **Withdrawals** switch on with `GOODCASH_SECRET_KEY` (server-only, Sensitive in
  Vercel). After the first deploy, open **Admin → Withdrawals** and press
  **Connect webhook** once. See section 19.
- **Subgraph:** set `SUBGRAPH_URL` (server-only; `NEXT_PUBLIC_SUBGRAPH_URL` still
  works as a fallback) to the exact deployed version's endpoint, and update it on
  every subgraph redeploy. Watch **Admin → Health** after any Goldsky change. See
  section 21.

---

## 18. Merchant reward drops + business lifecycle (Phase 3)

**What it is.** GoodSpots (businesses) can now post **task-locked reward drops**: a
hunter completes a real task in-store ("Buy any coffee"), the merchant scans a
one-time code to approve, and the reward G$ is released. It turns drops into a
merchant acquisition + loyalty tool — the revenue-facing phase of the roadmap.

**The loop (all off-chain gated; the escrow reuses a normal drop).**
1. A merchant creates a reward drop from `/merchant`: funds it, pins it at their
   spot, tags it on-chain as `[T:spotId]`, and stores the task text server-side.
   The drop shows a gift tag on the map. Owners must be GoodDollar-verified
   (checked in the app and again on the server).
2. A verified hunter at the shop sees their **one-time code appear on its own**
   (QR plus six digits; `/api/task/qr`, GPS re-checked). It's also on the **shop
   sheet** and right on the **payment receipt**, since paying is usually the task.
   See section 26.
3. The merchant opens **Approve a reward**, scans the code (or types the six
   digits) and taps **Approve**. Only the spot owner can approve; the code is
   burned (single-use) and a per-merchant daily cap applies.
4. `/api/claim-proof` **fails closed** for `[T:]` drops unless a fresh approval
   exists. The hunter's app then claims **automatically**; no Claim tap.

**Business lifecycle & moderation.** Every business now carries a status —
`pending → active → paused / suspended / rejected`:
- **Merchants register into `pending`** (invisible on the map until approved) and
  can **edit**, **deactivate (pause)**, and **reactivate their own** paused business
  — all wallet-signed.
- **Admins** (`/admin/businesses`, with a live pending-count badge) **approve /
  reject** pending ones, **suspend** any, **reactivate** suspended/paused ones, and
  **create a business directly** (goes live immediately).
- **Only an admin can restore an admin-suspended business** — the merchant can't.
- Legacy spots (no status) are grandfathered as `active`, so nothing pre-existing
  disappears. Only `active` businesses appear on the map, accept payments, or can
  run/approve reward drops.

**Why it matters.** It gives a shop a concrete reason to fund drops (foot traffic,
verified-human customers, provable redemption), while admin approval keeps the map
trustworthy. Security holds end-to-end: single-use dynamic QR (a photo is useless
a minute later), owner-only approval, GPS still required, and a fail-closed claim gate.

---

## 19. Withdraw G$ to a Nigerian bank (GoodCash)

**What it is.** A **Withdraw** button in the account modal turns G$ into naira in
the player's own bank account, powered by GoodCash. Pick an amount (25%, 50% or
Max chips), choose the bank and account number (the bank's own name for the
account is shown before anything is signed, and accounts can be saved for next
time), review, and sign **one** transaction. Progress is shown in plain steps
until the money lands; recent withdrawals are listed in a collapsible section.

- **Dollars and today's rate.** The amount can be typed in G$ or in dollars (the
  switch under the amount; the choice is remembered on the device). The other
  unit is shown live underneath, the balance shows its dollar value, and the
  quote card always shows today's rate ($1 in naira, and what G$ is worth). The
  rate comes from a GoodCash quote, so it's the price the withdrawal gets; a
  dollar amount is turned into whole G$, rounded down (`lib/cashoutRate.ts`).
  The review step shows the G$ sent with its dollar value.
- **One signature, fee included.** GoodDrops' 1% is taken in G$ in the same
  transaction (a batched call), straight to the GoodDrops wallet; GoodCash's
  partner fee is 0%. Email and Google players pay no gas (sponsored).
- **Limits.** At most 200,000 G$ per withdrawal, no daily limit. The GoodDrops
  wallet (`0xB291…b1C7`) has no GoodDrops cap; GoodCash's own per-withdrawal
  maximum still applies to everyone. Enforced on the server (`withdrawCapG` in
  `lib/goodcash.ts`), mirrored in the UI.
- **Nigeria only.** Shown to visitors in Nigeria (Vercel's country header, with
  the device time zone as a fallback); everyone else sees a short, clean message.
- **Safety.** The router address is fixed in code (never taken from an API), every
  transaction is checked before it's reported to GoodCash, the webhook is
  HMAC-verified, and test-mode orders never touch production Redis.
- **Admin.** **Admin → Withdrawals** shows central totals (G$ withdrawn and the
  naira paid out), every order with its status, and the webhook connection.
  Receipts are admin-only, to keep the player's screen simple.

**Why it matters.** Players can finally turn what they found into money they can
spend, without leaving the app or learning how an exchange works, and GoodDrops
earns 1% on every withdrawal.

---

## 20. Faster sign-in and smoother loading

**What it is.**
- **Magic loads only when it's needed.** The email/Google wallet SDK used to load
  (with its iframe) for every visitor. Now it loads for someone signing in, or
  for a returning signed-in player restoring their session; a new visitor
  downloads none of it (`lib/lazyMagicConnector.ts`). Together with the other
  first-load trimming, the home page's first load went from 381 KB to about 306 KB.
- **No "Sign in" flash for signed-in players.** While a saved session restores,
  the nav shows a neutral placeholder, and a full-screen brand loader covers the
  app from the very first frame (no flicker). New visitors never see the loader.
  The rules live inline in the page head, so they apply before any stylesheet.
- **One loading screen for Google sign-in.** Returning from Google shows the same
  brand loader ("Signing you in"), never a second, different loader on top.
- **Toasts** are light cards matching the app: bottom-centre on large screens
  (clear of the nav, the wallet panel and the map controls), top on phones
  (clear of bottom sheets). A message is never shown twice (e.g. "Sent" appears
  only if the Send window was closed before the transfer confirmed).

**Why it matters.** The first seconds decide whether a new player stays. Less
code to download and no flicker or double loaders make the app feel instant and
trustworthy.

---

## 21. Drop data engine — fast, frugal and resilient

**What it is.** Every screen that shows drops (map, profiles, rankings, stats,
quests, events, competition, admin analytics, sponsor dashboard) reads from a
**server-side drop mirror** instead of asking Goldsky directly.

- **Incremental.** The mirror loads all drops once, then refreshes with ONE small
  query for "drops changed since block N" (graph-node's `_change_block` filter).
  A full scan of the ~11k drops used to take 12 requests and ~19 s and ran for
  every profile, ranking and stats rebuild; a refresh is now one request.
- **Warm starts.** A compressed snapshot (~360 KB) in Redis lets a new server
  start with one read plus one change query. A full reload runs hourly in the
  background, so no visitor ever waits for it.
- **Never hangs.** Fast screens (map, My Drops, ticker, referral checks) use a
  hedged request on a cold server: the mirror and a small direct query run
  together and the first good answer wins. Every Goldsky call has a timeout and
  a short retry that respects rate limits (`lib/subgraphClient.ts`).
- **Rate-limit safe.** Goldsky's Starter plan allows 20 requests per 10 s per
  project. Concurrent requests share one sync, `?fresh=1` can't force rebuilds
  more than every few seconds, rankings and stats share one leaderboard build
  (`lib/boardSnapshot.ts`), and quests and the weekly recap read the mirror
  instead of one query per person.
- **Survives an indexer outage.** When the subgraph falls more than ~5 minutes
  behind the chain, the map is corrected from the contract (found chests leave,
  new ones appear), My Drops re-reads its active drops' status, and the drop page
  always takes its state from the contract (`lib/chainDrops.ts`). An outage can
  no longer read as "this player hasn't done anything" (referrals return
  "try again" instead).
- **Browsers never call Goldsky.** The drop page, sticker, sponsor dashboard,
  referral check and admin analytics go through cached API routes
  (`/api/drops/[id]`, `/api/sponsor/drops`, `/api/referral/settle`,
  `/api/admin/analytics`); the endpoint is no longer in the browser bundle, and
  the admin and sponsor pages no longer download the whole drop history.

**Why it matters.** Goldsky paused the project in November 2026 after the
Starter limits ran out. This cuts subgraph traffic to a trickle, keeps the
leaderboards and profiles fast as drops grow, and keeps the map truthful even
while the indexer is down. Covered by unit tests (`dropMirror`, `subgraph`,
`subgraphClient`, `chainDrops`, `adminAnalytics`, `weekActivity`, `serverCache`).

---

## 22. Win cards: an ad in every claim

**What it is.** The moment a hunter wins, their **win card** is drawn and shown as
a preview: a 1080x1920 image made for WhatsApp and Instagram Status
(`lib/winCard.ts`, drawn in the browser, no server). Flat brand blue and tight
DM Sans, the open gold chest from the claim moment, the exact amount ("1,000 G$",
never abbreviated), the naira it's worth in the bank for players in Nigeria
(live GoodCash rate), the clue, and a white panel with a QR code that carries
the hunter's invite link. **Share my win** opens the phone's share sheet with
the image attached; on a computer it saves the card and copies the message.
Tapping the preview opens it full size.

**Why it matters.** Every win becomes a post with a scannable invite on it, at
the moment the hunter is happiest to share.

---

## 23. The claim moment: sound and touch

**What it is.** The gold chest now chimes: a short two-note coin sound made in
code (no audio file), quiet, played with a phone buzz on the exact frame the
coins burst out (`lib/sound.ts`). Audio unlocks on the player's first tap, as
phones require; where sound isn't allowed it simply stays silent.

---

## 24. City vs city

**What it is.** A **Cities** tab on Rankings: this week's G$ found per city
(Monday 00:00 WAT onward, the same week as the quests), with finds, hunters
(counted by identity) and drops hidden. The leader wears the crown; each city's
bar shows how close it is to first; the visitor's own city is marked "You" when
they've already allowed location (it never asks). Cities come from where drops
really are (`lib/cities.ts`; 99% of drops fall in a listed city), and the board
is built from the shared drop mirror at most once a minute
(`/api/board/cities`).

**Why it matters.** Local pride is the strongest growth loop for a real-world
game: Kaduna vs Lafia vs Hyderabad gives every hunter a team without anyone
having to form one.

---

## 25. Subgraph running totals (live)

**What it is.** The indexer now also keeps `GlobalStats`, `DailyStats` and
per-wallet `Account` totals, updated as each drop is created, claimed or
reclaimed (`subgraph/`). The `Drop` entity is unchanged, so every current query
keeps working. It deploys as a separate version (`npm run deploy` in
`subgraph/`, `gooddrops/1.1.0`), and `npm run verify -- <url>` checks every
total against a full count of drops before anyone switches the app to it.

**Live since Nov 2026.** The app reads the indexer through the Goldsky tag
`gooddrops/prod` (now 1.2.0), so future upgrades only move the tag: no env change
or redeploy. The public **/stats** page (and its share image) and **Admin →
Analytics** take drop counts, G$ amounts, the claim rate and the 14-day charts
from these totals (`lib/indexerTotals`): exact for the whole chain, in one small
query. Numbers counted per person (droppers, hunters, users, active today) and
the top lists still come from the drop mirror grouped by GoodDollar identity,
because the indexer counts wallets, not people. If the totals can't be read
(indexer down, or pointed at an older version), both pages quietly use the
mirror for everything, as before. Totals that don't add up are rejected, not shown.

**Transactions counted once (1.2.0, Dec 2026).** "Transactions" used to be
drops + claims + take-backs, so one transaction that hid 20 drops counted as 20
(about 37,100 shown against about 24,100 real on 14 Dec). Version 1.2.0 keeps a
`Tx` row per transaction hash and a `transactions` total on `GlobalStats` and
`DailyStats` that goes up only the first time a transaction is seen, across
hiding (`createManyDrops`), claiming and taking back (`reclaimManyExpired`).
`npm run verify` checks it against the distinct drop transactions plus claims,
with take-backs giving a range because drops don't record their take-back
transaction. /stats, `/api/stats` and Admin → Analytics show this number. The
drop mirror can't tell which drops shared a transaction, so without the indexer
the count is left out (hidden on /stats, "—" in Admin) instead of overstated.

---

## 26. Shop rewards in two steps

**What it is.** Earning a shop reward used to take a hunter five steps (find the
reward, tap "I did it", show the code, come back, tap Claim) and the shop a
wallet signature for every customer. Now:

- **Customer:** do the task, show your phone. The code is already on screen at
  the shop: on the reward itself, on the shop's sheet ("Reward here"), and on
  the G$ payment receipt. When the shop approves, the G$ is sent automatically
  (`hooks/useDropClaim`, shared by every claim screen). Before setting off, the
  reward says what the task is and asks for sign-in/verification up front.
- **Shop:** confirm once to **unlock the scanner for 12 hours**
  (`lib/scannerSession`), then each customer is scan → Approve, with no wallet
  prompt. The camera opens on its own, ignores the code it just approved, and
  returns to scanning by itself. "Lock scanner on this phone" and signing out
  end the unlock. On phones, "Approve a reward" is the first thing on `/merchant`.

**How it stays safe.**
- **Verification is never skipped.** Customers must be verified to get a code
  and to claim. Shop owners must be verified to save a reward, unlock the
  scanner, and on every approval; a failed GoodDollar read means "try again",
  never "verified".
- **The scanner unlock is narrow.** It's a separate 12-hour, SameSite=Strict,
  httpOnly cookie accepted only by `/api/task/approve`, stored in Redis only as
  a hash. The 30-day wallet session still only unlocks reads.
- **Every approval re-checks** that the wallet owns the reward's shop and that
  the shop is live.
- **Single-use, expiring codes.** The server hands a customer the same code
  while it's fresh (`lib/taskCode`), so reopening never swaps it mid-scan, and
  replaces it shortly before it expires.
- **One reward, one customer at a time.** Rewards held for someone else are
  skipped automatically (`lib/taskRewards`, `/api/task/available`), and an owner
  can't earn their own shop's reward.
- **Older shop pages keep working.** The per-scan signature is still accepted.

**Why it matters.** The reward is a promise made at the counter. Two steps
instead of five means customers actually finish, and a busy shop can serve a
queue without a wallet prompt per person. Covered by unit tests (`taskCode`,
`taskApprove`, `taskRewards`, `sound`).

---

## 27. Explorer avatars

*Since December 2026 players build their own avatar (section 31). Explorers
still draw for anyone who hasn't built one.*

**What it is.** Every person is now a GoodDrops explorer: 12 illustrated
characters (women and men, bucket hats, braids, headwraps, binoculars, maps),
each in 4 skin tones, on 4 backgrounds (brand blue, orange, mint, lilac). The
picker shows a live preview, skin tone and background swatches, and the twelve
explorers redrawn in whatever tone and background you pick, so what you tap is
what you get. It is the same component in onboarding, Edit profile and the
global avatar sheet. A choice is one id (`ex-c07-t3-b2`) saved through the
existing signed endpoint.

**Old avatars.** Anyone who picked a retired emoji or 3D avatar, or never picked
one, is shown an explorer derived from their address: random-looking, but always
the same for that person, with no profile rewrite. They also get the "Pick your
explorer" sheet once (opened on that explorer), which they can skip.

**Assets.** Transparent busts in `public/avatars/explorer/` (512px, ~20 KB) plus
128px copies in `sm/` that avatars of 64px or less use (leaderboards, lists).
Generated with gpt-image-2 (one sheet per character, all four tones on it, so
the face is identical across tones) and cut out locally.

**Why it matters.** The old set (3D busts and emoji gradients) didn't look like
GoodDrops. Explorers match the brand and the game, and the skin tones let
everyone see themselves in it. Covered by `lib/avatars.test.ts`.

## 28. Referrals that always count

**The problem.** People were inviting friends and their count wasn't moving. Four
causes: the credit was tried only at the instant of the friend's first claim, in
that one browser tab, before the drop index had seen the claim, and never again
unless they reopened the app (and after 3 days it was refused for good); the
invite lived only in the browser that opened the link, so WhatsApp/X in-app
browsers lost it; non-Magic wallets were asked to confirm in the background,
which they ignore; and a GoodDollar root change split one referrer's count in two.

**How it works now** (`lib/referralLedger.ts`).
- **Accept early, count later.** As soon as a newcomer signs in, their wallet
  confirms the invite (silently for Magic; a one-tap "You were invited" card for
  MiniPay, Valora, MetaMask). The server saves it, then counts it the moment they
  are verified and have claimed or hidden a drop: re-checked after every claim
  (with back-off while the index catches up), on every visit, and by a sweep
  every 10 minutes (`/api/cron/referrals`), so they never need to come back.
- **Same rules, applied fairly.** Verified human, an active player, not the
  referrer, first referrer wins, and new: they hadn't been playing for more than
  3 days *before they accepted* (so signing up today and claiming next week
  counts). Invites that never qualify expire after 30 days.
- **One account per referrer, for good.** A referrer's referrals live under an
  account fixed the first time they're credited (`gd:ref:acct:*`), so a lapsed
  check or re-link no longer splits them. `scripts/referral-accounts.ts` binds
  existing referrers and merges the one split account found (run after deploy).
- **Links survive.** `?ref` stays in the address bar (so "Open in browser" keeps
  it), first invite opened wins on a device, and a share link's `ref` is replaced,
  never doubled. Anyone new whose invite still got lost can add **"Did someone
  invite you?"** on their profile (username or pasted link).
- **Referrers see what's coming.** The profile shows "3 more on the way" for
  friends who accepted but aren't counted yet.
- **Airtight writes.** The invitee's identity is claimed with SET NX (racing
  credits can't both win), credit times never move, identity reads fail closed
  (an outage means "try again", never a credit to the wrong account), public
  endpoints are rate limited per IP, and prize payouts still run once per new
  referral. 56 new tests cover the rules, races, outages and every route.


## 29. First drop bonus

- **The nudge.** Right after a verified person claims their daily G$ (and,
  gently, on a visit: at most every 3 days, 5 times in all), anyone who has never
  hidden a drop sees "Hide your first drop": a small map scene, three steps, and
  one button that opens the drop drawer (`/?drop=1` from any other page). The
  drawer shows "First drop: we send you 200 G$" while the offer stands.
- **The bonus.** Once their first drop is live, 200 G$ goes from the reward
  wallet to the wallet that made it, and the "Your drop is live" screen shows it.
  One per person (identity root, SET NX), verified humans only, and only for
  people whose first ever drop is on or after 24 Nov 2026.
- **Never lost, never doubled.** The app reports the drop at once (checked
  on-chain, so the indexer's lag doesn't matter); loading the app also registers
  it, and `/api/cron/referrals` retries any bonus still owed every 10 minutes
  (e.g. while the reward wallet is short). Sends share the referral payout lock,
  are marked before broadcast and rolled back if nothing was sent.
- **G$ circulated now counts itself.** Referral competition payouts and
  first-drop bonuses are read live (`lib/circulation.ts`), so the public figure
  rises with every payment. Prizes paid by hand still go in `REWARDS_BASE_G`.


## 30. Season forms and the competition lineup

- **Every competition in one place.** `/competition` opens with "All competitions
  this season": points races, the referral race, the content competition, the
  feedback challenge and the hunt streak, each with its prize, a live status
  ("Live, until 19 Dec", "Race 2 starts Wed 23 Dec", "Ended") and where to go.
  Points and referrals open their board below; the forms open their page. The
  dates live in `lib/seasonLineup.ts`.
- **Feedback challenge (`/feedback`).** Six questions for verified players with a
  username; anyone not verified yet gets the verify step first. Players can send
  feedback more than once (up to 10 answers each, in numbered slots under their
  GoodDollar identity, each written with HSETNX); after sending, the thanks has
  "Send more feedback". Admin > Season forms shows who sent each answer and how
  many people answered, so each person counts once for prizes. Prizes: 5 most useful
  answers at 8,000 G$ and 30 drawn at 2,000 G$.
- **Content competition (`/content`).** X only. Pick video, thread or cash-out
  story, paste the X post link and the X username. Posts must tag @gooddropss,
  @usegoodcash, @gooddollarorg and @Celo, and entrants must follow @gooddropss
  and @usegoodcash; the form and the API both require the player to confirm
  both, and the page spells out what quality means. Verified players only, up to
  3 entries per category, and each post can be entered once (deduped on the post
  id, so x.com, twitter.com and any name in the path count as the same post;
  TikTok, Instagram and profile links are refused). Each step is a single atomic Redis command, undone if
  a later step fails.
- **Safe to fill in on a cheap phone.** Answers are kept on the phone until sent,
  an expired sign-in asks once and resends, identity reads fail closed, and both
  forms only accept entries inside their window (12 Dec 10 am to feedback's
  close at 6 pm on Mon 21 Dec, extended from 19 Dec and then from noon, and content's at 11:59 pm
  WAT on 30 Dec).
- **Admin > Season forms** lists every answer and entry with Copy CSV for judging
  and the draws.
- **"Congratulations!" prize card.** After a points race is paid, each winner sees one card the next time they open the app: a drawn medal (gold, silver, bronze, then white for 4th to 10th) with their place, the amount, and "Done". Players in Nigeria also see that GoodCash withdraws it to their bank instantly (only while withdrawals are on). The pay script (`scripts/pay-points-race1.mjs`, not committed) records each prize at `gd:comp:prize:<race>:<root>` after the transfer confirms and adds it once to `gd:comp:prize:g`, which G$ circulated counts. `GET /api/comp/prize?address=` serves them; each phone shows a race once.
- **Every state says what to do next.** The competition page:
  - retries its settings once, then shows "We couldn't load the competitions" with Try again, rather than guessing that nothing is running;
  - names the race on the points board ("Race 1 · 12 Dec to 20 Dec");
  - during the 21 to 22 Dec break before race 2 (moved from 26 Dec to Wed 23 Dec, 9 am WAT), says race 1 is over, counts down to race 2, gives the payday and says everyone starts from zero, then loads race 2 when it opens;
  - flags a board that couldn't refresh;
  - asks signed-in players who aren't verified to verify before they can score;
  - after the season, says it has finished and when the last prizes are paid.

  The lineup's statuses are read in the browser, not baked in when the page is built.
  The forms:
  - keep loaded answers when a reload fails and offer Try again;
  - show the thanks at once, and keep showing it after the challenge closes;
  - say when the "confirm it's you" step was skipped;
  - swap in the closed notice if the window ends while the page is open;
  - check whether an entry went in before calling a lost reply a failure;
  - show busy buttons as "Sending".
- **Past race standings stay on the board.** Each points race's final board is
  saved once it has closed: by the first board load two minutes after the close
  (late-indexed last-minute drops are in by then), or at the latest just before
  the admin switches the config to a new race, which refuses the switch if the
  save fails. Saved once and never changed (`gd:comp:final:<id>`, indexed in
  `gd:comp:finals`), served by `GET /api/comp/final`. While race 2 runs, the
  board has a "Race 2 | Race 1 · final" switch; the final view shows when race 1
  closed, that the top 10 are checked before payment and the payday, and the
  signed-in player's finishing place and prize. It shows the board as it stood
  at the close, not any fair-play changes made afterwards.
- **Hunt streak counting.** `GET /api/comp/streak?week=1|2|3[&address=]` (public,
  read-only) counts each week (Sun to Sat, Nigeria time): finds of drops worth
  100 G$ or more hidden by another person, one row per person (wallets and
  re-verified identities folded together, as on the points board), qualified at
  3 different days, paused players excluded. Each qualifier gets the 67,000 G$
  pot shared equally, capped at 2,000 G$, in whole G$ (`lib/huntStreak`).
  `node scripts/hunt-streak-week.mjs <week>` writes the week's payout list once
  it is final (2 minutes after it ends) and flags anyone whose finds all came
  from one hider; `--preview` shows the week so far. It sends nothing.
- **Hunt streak progress on /competition.** A card under the lineup shows the
  week's seven days (found days ticked, today outlined), "2 of 3 days" with what
  to do next, "not enough days left" with when the next week starts, "You're in"
  with the payday, last week's result, how many have qualified and the share
  right now. Signed out: the rules and a sign-in button. It has its own loading,
  error (Try again; finds still count) and stale states, shows from 11 Dec to
  6 Jan only, and uses `brief=1` so it never downloads the full player list.
- **"Your streak paid off".** After a Monday payout, each paid player sees a
  card once on the map: the amount, the week's days as seven pills, and "keep
  it up" with this week's dates and next payday (streak rewards are paid every
  Monday). It waits until nothing else is open and is remembered per phone
  (`components/season/StreakRewardPrompt`, `lib/streakReward`,
  `GET /api/comp/streak/reward?address=`). Players who weren't paid never see it.
  Paying is `node --env-file=.env.local scripts/pay-streak-week.mjs <week>`
  (dry run, then `--send`; kept out of git like the other pay scripts): it
  checks the live count matches the list, pays each person's payout wallet if
  the app has one, else their own, skips anyone not verified, keeps a ledger,
  and after each confirmed payment stores the record the card reads
  (`gd:hs:paid:<week>:<root>`) and adds it to `gd:hs:paid:g`, which G$
  circulated counts by itself.
- **All six ways to win are on the lineup**, including the always-on welcome
  chest. Two rows of three from laptop width, a sideways scroller below it.
- **Background tabs don't poll.** Every board's 60-second refresh pauses while
  the tab is hidden and refreshes once when it comes back.

### Take back drops nobody found

- **A prompt tells people about G$ stuck in their expired drops.** Drops that
  ran out before anyone found them keep their G$ in the contract until the hider
  takes it back, and most people never open My Drops to do that (about 172k G$
  across 532 players on 12 Dec). Signed-in players with 50 G$ or more waiting
  see "G$ waiting for you" with the total and one button, "Take it back". There
  is no option to put drops back on the map here; that stays on My Drops.
- **Checked once per visit, quietly.** `/api/drops/expired` answers from the
  in-memory drop mirror and reads the chain (one multicall) only for wallets
  that have something waiting. It waits for no other dialog to be open, never
  shows on My Drops, a drop page, admin or sign-in flows, and "Not now" quiets
  it for 3 days per wallet.
- **Safe to send.** The contract's batch take-back fails as a whole if any drop
  in it changed, so the list is re-read from the chain right before sending.
  Drops only count once they expired a minute ago (block time can trail the
  phone). Everything goes back in one transaction (up to 400 drops, about 4.2M
  gas; each drop adds only ~10k on top of ~240k fixed), so it's one
  confirmation however many drops someone has. A slow
  confirmation says so and never offers a second send. Email and Google players'
  gas is covered by sponsorship like any other take-back.

### Continue with GoodCash

- **GoodCash users sign in with their GoodCash email** and get the same wallet
  they use there, the same way Moonshard players already do. Partners are now a
  list (`lib/partner.ts`): Moonshard still comes from the `NEXT_PUBLIC_PARTNER_*`
  env vars and keeps its connector id, so nobody signed in through it is signed
  out; GoodCash is built in with its publishable key and can be hidden with
  `NEXT_PUBLIC_GOODCASH_SIGNIN=0`. Gas sponsorship stays off for GoodCash wallets
  until `NEXT_PUBLIC_GOODCASH_SPONSOR=1`, after a real sponsored send is tested.
- **A calmer sign-in sheet.** With more than one partner, they sit side by side
  under "Already have an account with one of these?" below Google and email,
  instead of stacking full-width rows. A returning partner user opens straight
  on their partner's email step. Only that partner's sign-in code is preloaded;
  the others load when tapped.

### Continue with GoodBuildIt (18 Dec)

- **GoodBuildIt users (goodbuildit.xyz) sign in with their GoodBuildIt email** and
  get the same wallet, like GoodCash and Moonshard. Built in with GoodBuildIt's
  publishable key, connector id `magic-partner-goodbuild`, logo
  `/partners/goodbuild.png` (their app icon, padded for the round frame). Hide
  with `NEXT_PUBLIC_GOODBUILD_SIGNIN=0`; gas sponsorship off until
  `NEXT_PUBLIC_GOODBUILD_SPONSOR=1`. GoodBuildIt must keep https://gooddrops.xyz
  and https://www.gooddrops.xyz on their Magic allowlist.
- **Three partners fit one row.** With three, the doors sit three across with
  the logo above the name, so nothing is cut off on a 360px phone.

### Add money with naira, pay GoodSpots in naira, admin tidy-up (19 Dec)

- **Add money (GoodCash top-ups).** Wallet has a third action, "Add money",
  for people in Nigeria. They type a naira amount (₦1,000 to ₦2,000,000, chips
  for 1k/2k/5k/10k), see a live quote ("about X G$, at least Y"), then pay
  inside GoodCash's own panel (bank transfer; GoodCash handles identity and
  bank details, we never collect them). A tracker follows the payment: waiting
  for your transfer, naira received, G$ arrived (confetti and a count-up).
  Status never moves backwards; polling slows after 3 minutes and stops after
  2 hours. Recent top-ups list under the form.
  - Files: `lib/topup.ts` (shared rules), `lib/topupServer.ts` (quote cache,
    tracking, Redis `gd:topup:*`), `lib/goodcashWidget.ts` (widget.js >= 0.4.0),
    `hooks/useTopUp.ts`, `components/topup/*`, `api/topup`, `api/topup/quote`.
  - A top-up is only stored for the wallet it pays into (checked against
    GoodCash, partnerRef `gd:<wallet>`). The GoodCash webhook now also handles
    `topup.paid_in`, `topup.delivered`, `topup.failed`; totals count once, on
    delivery.
  - Hidden until `NEXT_PUBLIC_GOODCASH_PK` (a `gc_pk_live_` key) is set and its
    mode matches the secret key. Live on 19 Dec: key set on Vercel, and GoodCash
    lists both https://gooddrops.xyz and https://www.gooddrops.xyz (their check is
    an exact match). A new key needs a rebuild (NEXT_PUBLIC values are baked in).
- **Add money, cleaner (19 Dec, later).** No preset chips and no wallet line:
  just the amount, a Naira / Dollars switch, the price and Continue. In dollars,
  the amount turns into naira at GoodCash's own rate (`/api/topup/rate`, read
  from their withdrawal price, cached 5 minutes) and the sheet says "You pay
  ₦X by bank transfer"; GoodCash takes naira only. Switching units keeps the
  exact amount until it is edited. Limits are stated in dollars too.
- **Wallet buttons as icons.** Send, Add money and Withdraw are round icons in
  one row; one shows its name (the open panel, else Add money). Pointing at or
  tabbing to another grows it to show its name while the rest fold back
  (`components/wallet/WalletActions.tsx`). Taps on phones open the panel at
  once. Fits a 320px phone.
- **Pay a GoodSpot in naira.** In Nigeria the pay sheet has a ₦ / G$ switch
  (naira by default, choice remembered). A naira amount is turned into whole
  G$ at the live rate and sent as the same free G$ payment as before
  (`lib/shopPrice.ts`).
- **Dollar figures fixed.** The default G$ to dollar rate was ten times too
  low (0.0000117); it is now 0.000115, so every "about $" in the app moved.
  `NEXT_PUBLIC_GDOLLAR_USD` still overrides it.
- **Admin "Money in & out"** (was Withdrawals): money added with naira (total,
  top-ups, people, average, recent with receipts) above withdrawals to bank.
- **Admin sidebar in groups.** Analytics, then Money, Map, Businesses, Players,
  System. Each group folds (remembered; the group you are in always stays
  open and a folded group still shows its waiting count). The whole sidebar
  slims to an icon rail with the Collapse button or the `[` key. The phone
  menu shows the same groups.

## 31. Build your hunter: the avatar studio

**More options (later on 12 Dec).** Dyed hair and beards (platinum, pink,
blue, purple, green), face details (freckles, blush or both), tinted aviators
and mirrored shades, round glasses in silver and black, more windbreaker,
denim, safari hat and head wrap colours, and G$ coins, sun rays and stripes
backdrops. A look's id keeps every slot at a fixed position and adds new ones
at the end. An id saved before a slot existed is shorter and still reads, with
the newer slots at their first option; a test checks every option from the
first release decodes unchanged.

**What it is.** Players build their own avatar from parts instead of picking one
of 12 explorers. There are two bodies (Male and Female) and five skin tones, from
Fair to Deep. On top of those: expressions (smile, wink, "found it"), ten
hairstyles in five colours, six beards in five colours, and eleven tops with
their colourways (tees, the GoodDrops tee, field vest, bomber, hoodie, kaftan,
denim, windbreaker, puffer). Also seven hats, five eyewear choices, eight pieces
of hunting gear, twelve backdrop colours and six patterns. That's hundreds of
millions of combinations.

**The studio** (`components/avatar/`) is full screen on phones and a two-column
card on desktop:
- The big avatar is on top, with undo and redo, the Male/Female switch, and
  shuffle (which keeps your body and skin).
- Below it, icon tabs drawn from the kit's own art, with a sliding underline.
  Swipe left or right to change category.
- Each option is a tile showing the item on its own: on a grey mannequin head
  for hair, hats, glasses and beards. Tapping it puts it on the avatar above.
- A colour strip shows the chosen item in each of its colours (your hairstyle in
  every hair colour, the hoodie in every colourway).
- A beard that matches the hair keeps matching when the hair colour changes.
- Switching to Female takes the beard off (undo brings it back).
- A change lands in one frame: the avatar waits until the new images are
  decoded, then the changed piece settles into place.

**Earned items.** The G$ medallion (first find), gold binoculars (10 finds) and
gold explorer hat (25 finds) can be tried on by anyone, but saving them needs
that many drops found, counted across linked wallets. The studio and the save
endpoint both check this.

**Sharing.** Saving opens a share step showing the hunter card the server draws
(`app/hunter/[address]/opengraph-image`):
- The card has the avatar, "Hey, I'm …", a line that levels up with what they've
  done, and their best numbers (`lib/hunterCard.ts`).
- It's also the link preview X shows for a hunter link.
- On phones the card goes through the share sheet; on computers X opens a ready
  post.
- "Save picture" gives a clean 1024px avatar for a profile photo.
- The profile has "Flex on X" too.
- Every post tags @gooddropss, @gooddollarorg and @Celo.

**Existing players.** Anyone still wearing an explorer gets a "Build your
hunter" invite, once the app is quiet (never over another dialog). "Later" asks
again in three days, and saving a built look ends it. People without an avatar
meet the studio in onboarding, which now also ends on the share step (Continue
moves on). Explorer ids still draw exactly as before, so nothing changes for
anyone until they build a look.

**Storage.** A look is one id, `k1-` plus two base-36 characters per slot, saved
through the existing signed avatar endpoint. New slots and options are only ever
appended, so saved looks keep their meaning.

**Art.** `scripts/avatar-kit-build.mjs` builds everything in
`public/avatars/kit/` (about 7 MB, WebP) from the source art kept out of git in
`gooddrops-brand-kit/avatar-kit/src`. Every item was drawn as an edit of one
body, so a layer is just the pixels that changed:
- Layers are cleaned, then feathered.
- Skin under expressions is repainted for each tone with a colour fit learned
  from the bodies.
- Tall hair is trimmed under hats.
- Colourways are recoloured from one drawing.
- Thumbnails are cut separately, and each colourway reuses its plain item's
  clean outline.

Files come at 1024px (share images), 512px and 128px (avatars drawn at 64px or
less).

**Tests.** `lib/avatarKit.test.ts` checks every option in every combination
that matters against the files on disk. `lib/hunterCard.test.ts` covers the
card's words, numbers and tags.

### Daily free actions, said plainly

- Email and Google players' actions are free up to a daily limit per person
  (`SPONSOR_PER_PERSON`, `lib/sponsorLimits.ts`). Past it, the app falls back to
  their own wallet. If that's short, they used to see a plain "needs a top-up",
  which read as broken. Now, when the app sees they have no free actions left
  (`GET /api/sponsor/left`, read only), they're told: "You've used today's free
  actions. More unlock tomorrow, or ask for a small top-up in the GoodDrops
  Telegram community to keep going now." That covers drops, finds, sends,
  take-backs and cash-outs.

## 32. Before you go, one verification story, and your progress

**Before you go** (`lib/dropReadiness.ts`, `components/drop/DropReadiness.tsx`).
Player feedback: show the rules before people travel. The drop sheet and the
full drop page now open with a short checklist:
- **When it ends**: "Ends today at 3:00 pm", orange in the last hour.
- **How close you must be**: "Claim within 100 m", with your distance and a bar
  that fills as you walk in. It says "Finding where you are…" while location
  is on its way and "Location is blocked" (with how to allow it) when the
  browser refused. "Turn on" asks the map for a fix.
- **Who can claim, checked against you**: "You can claim this" for a verified
  hunter, or Sign in / Verify / Verify again / Retry; "You hid this one" for
  your own drop.
- **What happens at the spot**: riddle, shop task, event or private drop, when
  they apply.

The header says "2 of 3 ready", "Set to go" or "Ready to claim". It replaces
the old time chip, distance meter, "in range" notice, shop heads-up, flash
notice and both verification notices.

**One verification story** (`lib/verificationCopy.ts`). Every screen (nav
banner, drop sheet, drop page, drop creators, shop rewards, event join) says
the same thing: a first verification lasts 3 days, after that 6 months. It
shows a date ("Verified until 11 Apr 2027") rather than a countdown, and says
"Verify again" instead of "re-verify". `IdentityStatus.verifiedUntil` carries
the exact end.

**Your progress** (`components/profile/ProgressPanel.tsx`), at the top of your
profile:
- verification and its date;
- your streak, toward the next streak goal (7, 14, 30 days);
- your place in this race;
- G$ and drops found;
- the badge you're closest to, with a bar ("Centurion, 37 of 100").

Every tile has its own loading, empty and error state, so one slow source never
blanks the rest. Locked badges show the same progress in their detail sheet.

**In the wallet sheet** (`components/wallet/WalletProgressRow.tsx`), one slim
row: the badge you're closest to with its bar ("Next: Centurion, 37 of 100")
and your race place (#12; greyed for a race that has ended). Tapping it opens
your profile. While loading it shows a skeleton row, and if there's nothing to
show or the read fails, the row is left out. The wallet's verify row uses the
same verification copy ("Verify" or "Verify again", with the end date). It
appears only when there's something to do: you've never verified, your
verification has ended, a first verification is about to end, or the account
is paused. Both data hooks (`useMyRace`, `useNextBadge`) are shared with the
profile panel.

**More badges** (`lib/badges.ts`): 16 new, 27 in all.
- New ladder steps: Centurion (100 finds) and Legendary Hunter (250); Patron
  (50 hidden) and Philanthropist (100); Gold Rush (5,000 G$ found) and Mother
  Lode (25,000); Unstoppable (14-day streak) and Iron Hunter (30).
- Feats: The Riddler, Crowd Pleaser (25 different finders), Full Cycle (find
  10, hide 10), Beacon (found within 10 minutes), Endless Well (5,000 G$
  hidden), Micro Funder (20 small drops), Event Host and Wanderer (5 places
  2 km apart).

They credit past play. Every badge has art: the eight illustrated pieces that
were waiting for a badge, plus medallions from `scripts/badge-art.mjs` for the
rest (struck-coin edge, tier stars along the rim). The badges API returns each
badge's progress, and a celebration shows at most three badges at once.

## 33. Admin: Coverage (where players are, where drops aren't)

`/admin/coverage` (password-gated, read only) compares where players are with
where drops are, in areas about 2 km across (`lib/coverage.ts`, tested).

- **Demand** comes from two signals:
  - players who turned on drop alerts, seen this week (counts only, never who);
  - finds in the last 30 days, and how fast they happened.
- **Supply** is drops live now, plus drops that expired unfound.
- **Each area gets a status**: needs drops (demand, nothing live), running low,
  too many (drops keep expiring unfound) or healthy. The list leads with the
  biggest gap.
- **Area names** come from the nearest named place within 3 km; the coordinates
  are always shown too.
- **The map** draws every area as a circle, coloured by status and sized by
  demand. It opens on the region of the biggest need, re-frames when the filter
  changes, and flies to an area picked from the list.
- **Each area** can be copied as coordinates or opened in Maps, for placing
  drops in person.
- It has loading, empty and error states.

The data behind it: `GET /api/admin/coverage`.

---

## 34. Spend it nearby

**What it is.** Every claim win now shows the closest shops that take G$ (up to 3
within 5 km), measured from the drop just claimed. The hunter is standing there,
so no extra location prompt. It appears on the map's claim sheet, the hunt-mode
win screen and the drop page.

- A shop within 150 m shows **Pay**: one tap opens its pay sheet, ready to pay.
- A shop further away shows its distance; tapping it opens the pay sheet, which
  now has a **Directions** button while you're out of range.
- No live shop nearby: one row, "No G$ shops near here yet", linking to
  `/merchant` so hunters can bring their shop on.
- Only live shops are listed (pending, paused and suspended never show).
- Pay-by-QR is unchanged: a shop's poster QR opens `/?spot=<id>`, its pay sheet.

**How it's built.** `lib/spendNearby` (pure, tested: radius, count, live-only,
bad coordinates, duplicates, stable order) and `components/SpendNearby`, which
reads the same CDN-cached `/api/spots` feed as the map, once per page load.
`PAY_RADIUS_M` lives in `lib/spendNearby` and the pay sheet imports it, so "Pay"
in the list always matches what the pay sheet unlocks. On the map and in hunt
mode a tap closes the win (marking the claim) and opens the shop's pay sheet; the
drop page links to `/?spot=<id>`. The welcome chest's win screen keeps its single
"hide G$ for a friend" step and doesn't show the list.

**Measured.** `spend_nearby_shown` (how many shops it listed, per surface) and
`spend_nearby_tapped` (rank, and whether Pay was open), next to the existing
`shop_payment_succeeded`.

---

## 35. Always-on sponsored drops

**What it is.** A sponsor sets a campaign up once (areas, days and hours, drop
size, daily limit, total budget) and drops go out by themselves every day. It
lives on `/sponsor?tab=always`, under the **Always on** tab.

- **Money stays with the sponsor.** They set a spending limit (an approve to the
  seeding wallet). The engine pulls only what today's drops need. Unfound drops
  come back and go out again. Withdrawing returns everything not found.
- **Review first.** New campaigns wait for an admin (`/admin/always-on`). The
  admin can approve, turn it down (a note is required, and the sponsor sees it),
  pause, resume or end and refund. Changing anything hunters see (name, words,
  colour, logo, areas) sends the campaign back for review. Pace and budget
  changes apply at once.
- **Every state shows.** Loading placeholders. Errors with a retry for the
  campaigns, wallet and activity. A note when a background refresh fails.
  Success notices for submit, save, pause, resume, withdraw and the spending
  limit. A warning when the wallet is low, an empty state, and a saved draft on
  this device with "Start over".
- **Copy is short.** Each card says one thing. "How it works" shows only before
  the first campaign. Before a campaign starts, its page shows the plan instead
  of a breakdown of zeros.
- Signing a campaign action only proves who the sponsor is; no G$ moves.
- Limits: up to 5 open campaigns per sponsor and 5 areas per campaign; a name of
  2 to 60 characters; up to 280 for the description.

**How it's built.** `lib/alwaysOn/*`:
- `config` holds settings, validation and the estimate.
- `schedule` paces drops evenly through the hours, in batches of at least 5.
  The day's last slot is exempt.
- `placement` places drops only at known spots: named places and recent public
  finds.
- `ledger`, `store` and `engine` handle the money. One run at a time. One pending
  money action at a time, recorded before it's sent and recovered from its
  receipt or the nonce. A balance check against what's held, and a stop below 1
  CELO.
- `seeder` is the real chain.
- `actions` and `auth` handle signed sponsor actions (10-minute window, each
  signature used once).
- `view` holds the status words.

The cron `/api/cron/seed` runs every 10 minutes. Approved campaigns are mirrored
as ordinary campaigns so the map, drop pages and claims work unchanged. The
seeding wallet is left out of the leaderboard. Approving the seeding wallet is
covered by gas sponsorship.

**Env.** `NEXT_PUBLIC_AON_SEEDER` (the seeding wallet; when unset, the tab shows
"Opening soon") and `AON_SEEDER_KEY` (server only, must match the address).
`CRON_SECRET` protects the cron.

**Tests.** Pacing, placement, ledger, the engine (with injected chain faults:
reverts, unsent, died before or after, stuck), actions, auth and facts. An
end-to-end test against the real contract on a local chain runs when
`AON_E2E=1`.

**Measured.** `aon_action` (action, ok) and `aon_approved` (amount).

## 36. Always-on impact reports

**What it is.** Every always-on campaign that has started gets an impact report:
open the campaign, then **Impact report**. It answers "what did my money do?"
with counts only.

- **Numbers.** People reached (verified people, each counted once even across
  wallets), G$ found, drops found of placed (with the found rate; drops still on
  the map are left out of the rate), cost per person, people who found their
  first GoodDrop through this campaign, and people who came back for more.
- **Charts.** People reached each day (Nigeria time, from the first drop to
  today, last 92 days at most), a table of areas (found of placed, people, G$),
  and finds by hour with the busiest three hours marked once there are 5 or more
  finds.
- **Who sees it.** The sponsor (their own campaigns only) and admins
  (`/admin/always-on`, the **Report** button). Nobody else, unless the sponsor
  shares it.
- **Sharing.** The sponsor can **Create a link** (`/impact/<token>`) and **Stop
  sharing** at any time, even after the campaign ends. The token is 16 random
  bytes, so links can't be guessed. Stopping deletes the link; making a new one
  gives a new address. Shared pages are not indexed by search engines and carry
  a preview card (name, people, G$, drops) for chats and posts.
- **Privacy.** No wallet addresses, sponsor address or coordinates ever leave
  the server in a report. Areas are the names the sponsor picked.
- **States.** Loading placeholder, error with retry, "Nothing to report yet"
  before any drop, link copied, link stopped, and a select-to-copy fallback when
  the clipboard is blocked.

**How it's built.** `lib/alwaysOn/report.ts` is a pure `buildReport` (client
safe). `server.ts` `reportFor` picks the campaign's drops (seeding wallet and the
engine's known ids or the campaign tag), resolves claimers to identity roots,
builds the report and caches it for 10 minutes (`gd:aon:report:{id}`). Live
campaign facts (status, name) are laid over a cached report. Shares are
`gd:aon:share:{token}` plus `shareToken` on the campaign; the signed actions are
`share` and `unshare`.

**Routes.** `GET /api/aon/report?id&owner` (sponsor), `GET
/api/admin/aon/report?id` (admin), page `/impact/[token]` and its
`opengraph-image`.

**Tests.** `report.test.ts` (people once across wallets, new and returning
people, found rate, day filling and the cap, areas, busiest hours, no addresses
in the output, the drop filter) and share/unshare in `actions.test.ts`.

**Measured.** `aon_report_opened` (surface: portal, shared, admin) and
`aon_report_link_copied`.

## 37. Shop cashback and the merchant dashboard

**What it is.** A shop can give part of each payment back. The customer pays at
the counter, and the cashback waits at that shop for them to collect on their
next visit. That gives them a reason to come back. The shop owner also gets a
dashboard of sales and customers on `/merchant`.

**How cashback works.**
- **Amount.** A percent of the payment (1 to 20%, default 5%), capped per payment
  (1 to 500 G$, default 50). Payments under the shop's smallest payment (default
  50 G$) earn nothing. Amounts are whole G$, rounded down. A shop can't save
  settings where the smallest payment would earn less than 1 G$.
- **Who earns.** Only verified people, once per person per shop per Nigeria
  day. The once-a-day limit counts the person, not the wallet, so a second
  wallet earns nothing extra. The shop's owner and its own wallets never earn.
  Cashback is earned when the payment is first recorded, from the customer's
  report or the till sync, whichever comes first.
- **Monthly budget.** The shop sets a budget for each Nigeria month (default
  5,000 G$). Each cashback holds its amount against the budget when it's
  earned. Once the budget is used, nothing more is earned that month, and the
  receipt says so.
- **Collecting.** From the next Nigeria midnight, for 7 days, a private drop
  waits at the shop for that customer only. It doesn't show on the map, in push
  notifications or in the live feed. The customer sees it on the shop's sheet
  ("Collect"), within the usual 100 m. If they don't collect it, the drop
  expires and the G$ goes back to the shop's cashback, ready for the next
  customer, with no new pull from the shop.
- **What customers see.** The receipt after paying says "You earned X G$ back"
  and when it's ready ("from tomorrow", or a date). It also explains when no
  cashback was earned (already earned today, not verified, budget used up). The
  shop's sheet shows the offer, cashback that's ready, and cashback coming later.

**Money safety.** The shop approves a spending limit to the seeding wallet.
That's the same wallet always-on drops use, and a new approval replaces the
old limit. The engine pulls only what the queued cashback is owed, capped by
the limit and the shop's balance, and only one money step runs at a time,
inside the always-on run lock. If the shop can't cover a cashback within 3
days, the cashback is let go and its budget returned. Pausing stops new
cashback. Turning off refunds what the seeding wallet holds for the shop and
lets queued cashback go. Each cashback is linked to its drop in the same write
as the ledger record, so a crash can't send it twice. An admin pause can only
be lifted by an admin.

**The claim gate.** `/api/claim-proof` recognises the `[P:][K:<spot>.<n>]` tag
on-chain, so a cashback claim fails closed when Redis is down. It signs only
when all of these hold: the drop came from the seeding wallet; the cashback
record exists and points at this drop; the claimer's wallet or identity
matches the customer who paid; the collect window has opened. Distance is
checked against the shop's location.

**The merchant dashboard.** Shown to a shop's owner on a live shop: today, the
last 30 days, customers in the last 30 days (and how many came back), all-time
sales, average sale, sales for each of the last 14 Nigeria days, new customers
this week, and a cashback row that opens the cashback settings. Customers are
counted as people, not wallets. The breakdowns use the newest 500 payments, and
all-time totals use the running totals. "New customers this week" is hidden when
the list is capped. The cashback settings show the offer, an example for a
1,000 G$ payment, this month's spending, collected, waiting and returned
cashback, and warnings for a low limit, a low wallet or an admin pause.

**Owner actions** (save, pause, resume, turn off) are signed messages, good for
10 minutes and only once. Starting needs a verified owner and a live shop.

**Admin.** `/admin/always-on` lists every shop's cashback with Pause, Resume and
Turn off.

**Routes.** `GET/POST /api/cashback` (owner view and signed actions), `GET
/api/cashback/shop?spotId[&address]` (the offer and the customer's own
cashback), `GET /api/spots/[id]/dashboard?owner`, `GET/POST
/api/admin/cashback`. The payments POST returns what the payment earned, even
when the shop's till recorded it first.

**How it's built.** `lib/cashback/config.ts` (rules, amounts, windows, tags,
signed message; client safe), `store.ts` (keys, earning, item states),
`actions.ts` (owner and admin actions), `server.ts` (after-payment hook, views).
Payouts run inside the always-on engine (`lib/alwaysOn/engine.ts`
`cashbackAll`) as account `cb-<spotId>`. The dashboard is a pure
`lib/merchantDashboard.ts`.

**Cost.** One transaction per cashback drop, plus one pull per run per shop
that owes cashback.

**Tests.** `cashback.test.ts` (rules, once a day across wallets, budget,
refusals, the payment link, one pull and one private drop per cashback, collect, reuse of returned
cashback, turn-off refund, unfunded let-go, crash recovery without duplicates,
actions and signatures), `merchantDashboard.test.ts`, and cashback tags in
`facts.test.ts`.

**Measured.** `cashback_earned_shown`, `cashback_action` (action, ok),
`cashback_approved`, and claims with surface `cashback`.

## 38. Badges 2: tiers, Limited copies and a wall you can search

The badge wall grew from 27 to 62 built-in badges, and admins can add numbered Limited badges. Earned badges are still append-only and badge ids never change (the on-chain type id is keccak256 of the slug).

**Tiers.** Common, Rare, Epic, Legendary, Mythic, plus Limited for any badge with a cap. Each badge shows its tier (coloured to match its medallion rim) and "held by N (X% of players)", where players are the holders of First Hunt.

**The wall** (`components/profile/BadgeGrid.tsx`, logic in `lib/badgeWall.ts`):
- search over name, description, tier and category: every word must match, and accents and case are ignored
- category chips with earned/total counts (Hunting, Hiding, Streaks, Explorer, Events, Shops, Community, Limited), showing only the categories that have badges
- a status filter (All, Earned, Almost there, Locked) and a sort menu (Earned first, Rarest first, A to Z)
- an empty state with "Clear filters"; 60 tiles drawn at first, then "Show more"; images lazy-load
- no emoji anywhere: every badge shows its own medallion, or its tier's medallion (`/badges/tier-*.svg`) if it has none

**New badges**

| Group | Badges |
|---|---|
| Event hosts | Crew (co-hosted), Crowd Starter (10 people at one event), Rush Hour (25 finds in the first hour), Full House (50), Clean Sweep (every drop found, 20 or more), Main Stage (200), Season Host (5 events with 10+), Festival Maker (3 events with 100+) |
| Event goers | Front Row (found at an event), Opening Act (first find at an event), Festival Circuit (5 events) |
| Hunting | Early Bird (4 to 7 am), Night Owl (midnight to 4 am), Hat Trick (3 in an hour), Photo Finish (within 60 s of hiding), Chain Breaker (last stop of a chain), Riddle Master (10 riddles), Jackpot (one 1,000 G$ find), Grandmaster (1,000 finds) |
| Streaks | Weekend Warrior (4 weekends in a row), Unbreakable (100-day streak) |
| Explorer | City Hopper (3 cities), Nomad (6), Globetrotter (2 countries) |
| Shops | First Spend, Came Back (cashback collected), Regular (same shop on 5 days), Shop Hopper (10 shops), Open for Business, Local Favourite (50 customers), Busy Counter (500 payments) |
| Community | Recruiter (1 verified friend), Ambassador (25), Kingmaker (100), Sponsor (a sponsored campaign people found G$ from) |

Past play counts straight away.

**How the numbers stay honest**
- *Events* (`lib/badgeEvents.ts`, pure):
  - Only approved events that have started count, and only drops hidden by the event's hosts.
  - People are identity roots, so three wallets count as one person.
  - A host's own finds never count toward their event, and a host never "attends" their own event.
  - The first find goes to the earliest claim; a tie goes to the lower drop id.
- *Shops:* `recordPayment` now also writes a payer index (`gd:spot:payer:{wallet}`, entries "spotId|Nigeria day").
  - The index is backfilled once from every shop's payment list (`ensurePayerIndex`, NX lock, ready marker).
  - Paying at your own shop never counts.
  - Customer counts read the newest 500 payments per shop.
- *Time of day:* local time comes from the city list's country (Nigeria +1, India +5:30), otherwise from longitude. Private drops at (0,0) are skipped.
- *Places:* only cities in `lib/cities.ts` count.
- *Came Back:* the drop must come from the seeding wallet and carry a cashback tag.
- *Missing data:* each fact group (events, shops, community) loads separately (`lib/badgeFacts.ts`). If a group can't be read, its badges show no progress and award nothing. Nothing is guessed and nothing is taken away.
- *Wallets:* a person's wallets are found from their drops (at most 20).

**Limited badges** (`lib/badgeAward.ts`)
- Admin sets "Copies" on a badge. Each holder gets a number ("#3 of 5"), first come, first served, at the moment their wall is checked.
- Each person's claim holds a lock. The counter goes up atomically and steps back down if it passes the cap, so the cap is never exceeded even when many people qualify in the same second (tested with 40 at once).
- In admin (`validateBadgeInput`):
  - A badge people already hold can't become Limited.
  - Once copies are out, the cap can only go up, never down or away.
  - Tier "Limited" can't be picked directly; it only comes from setting a number of copies.

**Routes**
- `GET /api/badges` now returns tier, category, share, cap, left and serial for each badge, plus `hunters`. Holder counts come back in one pipeline.
- `lib/badgeDefs.ts` holds `loadDefs`, `loadSets` and `defForTypeId`, shared by the wall, meta, image and admin routes.
- The saved-badge card (`/api/badges/image/[typeId]`) now shows the real medallion on brand blue. The medallion is read from disk and inlined; `next.config` traces `public/badges` for this route.
- The meta route adds Tier, Category and Copies attributes.
- The badge-unlocked toast shows the rarest new badge first and names its tier or copy number.

**Art:** `scripts/badge-art.mjs` draws every medallion and needs no generation credits. Tier sets the rim colour and the number of stars; Limited is onyx with a gold ring.

**Tests:** `badges2.test.ts`, `badgeEvents.test.ts`, `badgeAward.test.ts`, `badgeWall.test.ts`, `badgeFacts.test.ts`.

## 39. Attribution tag (ERC-8021)

Every contract call GoodDrops sends on Celo ends with a 27-byte tag saying "gooddrops". Contracts ignore it; Celo and Prezenti read it to see what the app brings to the chain. Nothing changes for the person using the app.

**Where it's added**
- Wallets in the browser (MetaMask, MiniPay, Valora, email wallets paying their own fee): `lib/useTaggedWrite`.
- Sponsored sends and wallets that batch: `toCall` in `lib/sponsor`. The sponsorship webhook approves exactly the same calls as before.
- GoodDollar's daily claim: `lib/goodSdk`.
- The server's wallets: `lib/celoWallet`.

**Rules**
- Only contract calls are tagged, never a plain CELO transfer: an email wallet upgraded for sponsorship bounces CELO that arrives with data.
- New code must send through the helpers above. `attribution.guard.test.ts` fails if something sends on its own.
- Prezenti and Celo count us by this code. Don't change it, or the count starts over.
- Payout scripts run by hand (`scripts/`) are not tagged.

**Checks:** `attribution.test.ts`, `attribution.guard.test.ts`, `sponsorPolicy.test.ts`, `e2e-chain/attribution.test.ts` (every wallet type on a fork), and `node scripts/check-attribution.mjs` for live transactions.

---

## 40. Admin: Valora (who comes through Valora, and what they do)

`/admin/valora` (password-gated, read only) shows people who signed in with their Valora wallet: how many, how many opened the app this week, the drops they hid and found, day by day, and the latest drops.

- **Who counts:** a wallet connected over WalletConnect that names itself Valora (`pairedWithValora`), in any browser. People are identity roots, so two wallets of one person count once.
- **When counting starts:** the day this shipped. Someone who connected before appears the next time they open GoodDrops, with all their past drops.
- **Only the Valora wallet's drops count.** If the same person also plays with an email wallet, that activity isn't included.
- **Connecting:** visits, taps on "Connect with Valora", successes and the reason for each failure, over 7 days.
- **Email sign-ins inside an app browser** are shown as a separate number. Valora doesn't identify its browser, so visits and this number are estimates.
- **The reports are unsigned**, so nothing may ever pay out or unlock because of them. Local development never sends any.

**Signing in inside Valora** (`lib/valoraFallback`)
- The sheet shows only "Connect with Valora". Email and partner sign-in are hidden, so nobody gets a second wallet by accident.
- They appear once connecting has failed (no connection, timeout, declined, an error, or the person tapped Start over) and stay for that visit, even after a reload.
- If this build has no WalletConnect door, they always show.
- **Outside Valora nothing mentions Valora.** Ordinary phone and laptop browsers, GoodDrops opened from the iPhone home screen, and browsers built on Android's WebView (Phoenix, Opera Mini, the Google app) get the normal sheet, and WalletConnect's list no longer puts Valora first. Detection is `isValoraBrowser` in `lib/valora`: the bare WebView user-agent with nothing added at the end.

Code: `lib/valoraStats` (maths, tested), `lib/valoraStore` (storage), `lib/valoraClient` and `ValoraRecorder` (browser), `POST /api/valora/seen`, `GET /api/admin/valora`.

---

## 41. GoodDrops Wrapped 2026

A story-style recap of each player's year at `/wrapped` (their own) and `/wrapped/[address]` (anyone's, to share). It works like a phone story: tap right for the next card, tap left to go back, hold to pause. It fills the screen on a phone and shows as a 9:16 card on a tablet or laptop. A phone on its side is asked to turn upright.

**The cards** (`lib/wrapped/slides`, `slidesFor`) show only what a player actually did, in this order:
1. Intro.
2. First find.
3. First hide.
4. Guess your drops (a game).
5. Found.
6. Chest: tap it open to see your biggest single find.
7. Distance covered.
8. Hour guess (a game).
9. Rhythm.
10. Hidden.
11. Your people: your top 3 finders as avatars, and your favourite hider.
12. Shops.
13. Cashed out: naira sent to the bank through GoodCash, drawn as a credit alert. Only on your own Wrapped and never shared.
14. "You actually did this" moments.
15. Friends brought in.
16. Rank, shown only in the top half.
17. Persona.
18. Next year's goals.
19. Summary.
20. Rating (your own Wrapped only).

Every card has its own Share button and a 1080x1920 image (`/wrapped/[address]/story-image?card=`). X gets a 1200x630 preview (`card-image`). Posts tag @gooddropss, @Celo and @gooddollarorg (`lib/wrapped/share.ts`).

**The numbers** (`lib/wrapped/stats`, tested)
- Each player is counted as one person (identity root), so linked wallets count together. The year is 1 Jan to 31 Dec.
- Naira cashed out through GoodCash gets its own card (`hasCashOut`), not a tile on the summary, so it never lands on a shared image.
- **Distance is kept honest.** Places that are only test pins don't count: whole-degree pins, and finds that sit far from both neighbours while the neighbours are close together. Neither does any hop over 1,000 km, or one faster than 130 km/h over 2 km.
- An audit of every player with a 2026 year (1,274) found 0 problems.

**The words**
- Claude (`claude-opus-5-5`, low effort, json schema) writes them once per person per year (`lib/wrapped/ai`). The model only ever sees numbers. Other players' wallets and names are never sent.
- Every number in the words is checked against the stats (`checkWords`). If a check fails, hand-written words (`fallbackWords`) are used instead.
- **Cost guards:** a daily cap of 1,500, an IP limit, one writer per person at a time (a Redis lock), and no writing from the image routes.
- **The wait is capped:** a first open waits at most 12 s. After that the hand-written words show, and Claude's finish in the background (`after`) for the next open.
- About $0.02 a player. It needs `ANTHROPIC_API_KEY` on Vercel; without it, everyone gets the hand-written words.

**Ways in**
- **A one-time popup**, `WrappedPrompt`. It appears for signed-in players after onboarding, only when nothing else is open.
- **A row in the wallet panel** and **a card on your own profile** (`WrappedEntry`), shown until 31 Jan 2027.
- These start loading the Wrapped as soon as a pointer or finger heads for them (`lib/wrapped/client`, one request per person per visit).

**Admin** (`/admin/wrapped`):
- how many people opened theirs and how many watched to the end,
- shares and views,
- opens per day,
- star ratings and written feedback.

Counts come from `POST /api/wrapped/event`; ratings from `POST /api/wrapped/feedback`, one per wallet, at most 400 characters.

**Music:** a quiet loop (`public/wrapped/music.mp3`, 58 s, about 700 KB) plays under the story, played by Web Audio so it loops without a gap and its volume works on iPhones. It starts on the first tap, fades out on the rating card and when the app goes to the background, and only loads once someone listens. The speaker button next to Close turns it off, and the choice is remembered on that phone (`lib/wrapped/music`, `components/wrapped/useWrappedMusic`).

**In the menu,** the Wrapped 2026 link stands out: brand blue with confetti dots, a lime icon and a slow shine (`components/wrapped/navLink.module.css`, off under reduced motion).

**Motion:** each new card floods out from where you tapped, headlines rise word by word from behind a mask, and the one big number on a card pulls into focus. All of it is off under reduced motion.

Code: `lib/wrapped/*` (stats, slides, copy, ai, load, track, promo, client, image), `components/wrapped/*`, `app/wrapped/*`, `app/api/wrapped/*`.

## 42. Shop points in the points race

Paying a shop on GoodDrops with G$ earns a few points in the points race. It's kept small because shops aren't near every player.

- **The rule:** each day you pay a live shop at least 50 G$ is 1 point, up to 5 points a race. Several payments or several shops on the same day still make 1 point.
- **What doesn't count:** paying your own shop, from any of your wallets. Payments to suspended, rejected or pending shops don't count either. Payments come from the till's record (`lib/spotPaymentStore`), which only keeps payments read from the chain and made by a person.
- **Settings:** points a day, the smallest payment and the most days are set on `/admin/competition` (`shopDayPoints`, `shopMinWei`, `shopMaxDays` on the race config). 0 points turns it off, and races before race 2 score exactly as before.
- **On the board:** a "Buy from a shop" box with a link to the map shows while the race is on or coming up, and "How to play" adds a "Pay at a shop" step when it's on. A player's details show their shop points, and your own card shows your shop days. Shop points count toward your base score, so your team bonus includes them too.

Code: `lib/compScoring` (`shopDays`, `basePoints`, tested), `lib/competitionV2` (reads the payments), `app/competition/PointsBoard.tsx`.

**Scoring safety, checked 23 Dec 2026**
- The closed-circle rule also looks at who people played with in the 30 days before the race. In a race's first hours everyone shares the same few contacts, and honest players were losing points. Points still come only from the race itself.
- A failed read of shop payments or of the paused list fails the whole board (the last good one is shown). It can never save a final board with points missing or a paused player on it.
- A pause also covers the person's referral account.
- Someone let through because the chain didn't answer isn't remembered as verified.
- Race settings can't be saved on top of a failed read (`lib/competitionConfig.test.ts`).

## 43. Player check (admin)

`/admin/player-money`, under Money, for the owner and the second admin wallet, which sends the top-ups (`canSeeMoney`). Only the owner can look up the owner, by any linked wallet (`canLookUp`), since their balance and totals would give away what they cashed out.

**Money in & out for the second admin.** They see every player's money in and out, and totals that add up to exactly those rows. The owner's own money is taken out on the server (`lib/ownerPrivacy`, tested), so it never reaches their browser. Pausing withdrawals and connecting GoodCash stay with the owner. Before sending a player more G$, paste their address or @username and see what they did with the last G$ the team sent.

- **The answer first:** one of "Using it", "One person finds them", "Using some of it", "Spent at shops", "Sitting on it", "Moved it out" or "Too early to tell" (under a day old). The rules are in `lib/playerMoney/trail` (`verdictFor`, tested). Drops they took back don't count as hidden. A player's own G$ counts as spent first (`oursLeft`), so cashing out their own winnings never counts against them.
- **The proof:** wallet balance, where G$ went since, drops they hid and who found them, everything the team sent, and recent activity. "Check from here" judges an earlier transfer, or one from someone else. All of a person's linked wallets count as one, and moves between them are ignored.
- **Worth a second look:** when one person finds most of their drops, when the two find each other's drops, when finders send G$ back, and drops made for one person.
- **Paused players:** a red warning at the top says not to send them G$ or CELO, and Ask Claude is hidden. The list of G$ you sent lately tags them too.
- **Ask Claude:** runs only when the button is pressed. Claude gets amounts, times and "Person A", never a wallet, username, shop or clue. Its answer is kept for a day unless the player's activity changes; at most 100 questions a day.

**Kept light.** Drops, names and linked wallets come from data the app already holds. Only G$ transfers are read from the chain: one shared list of what the team sent (30 days the first time), and the player's own transfers from their last top-up. Both are saved (`gd:pm:*`), so later checks read only new blocks. If any read fails, nothing is shown, because a history with holes could make an honest player look bad.

"The team" means the admin wallets in `lib/admins`. G$ from the reward wallet counts as the player's own prize.

Code: `lib/playerMoney/*` (transfers, trail, report, ask), `lib/ownerOnly`, `components/admin/PlayerMoney*`, `components/admin/OwnerGate`, `app/api/admin/player-money/*`.

## 44. Our own gas server

Pays the network fee for email and partner sign-ins from a small CELO wallet we own, instead of through Alchemy. **Off until the owner switches it on.** Wallets with their own CELO (MiniPay, Valora, MetaMask) never use it.

**How it works.** The player's wallet signs the action as before (EntryPoint v0.7, no contract change). `POST /api/gas/send` checks it, runs it as a trial, then sends it from the gas wallet. A brand-new wallet's one-time upgrade goes in the same transaction. `useSponsoredWrite` hasn't changed for the rest of the app.

**The switch** is on `/admin/health`: off, testers only, a percentage of wallets, or everyone. Off takes effect within seconds, with no redeploy. If our server can't pay, the app asks Alchemy, but only once our server has promised never to send that request.

**One tap never runs twice**
- A signed request can run only once on chain. Our server also records the exact transaction, in the same step that takes its number in the queue, before sending it.
- A "no" is binding: the request is marked dead, so a late copy can't send it.
- The browser remembers an unfinished action for up to a day and settles it before anything new. The same action within 3 minutes counts as a retry; later, the player is told the first one went through.
- An action that got stuck for more than 5 minutes is cancelled, never run late.

**What it pays for:** the same list as Alchemy's check (`lib/sponsorPolicy`), for verified people only. Limits: 40 actions a person a day (shared with Alchemy), 15 CELO a person, 150 CELO a day in all, of which 20 for new wallets, and a price ceiling of 600 gwei. If storage is down, it refuses.

**Watching it:** the health page shows the balance and CELO used (to 3 decimal places), days left, spend and refusals per day. Admins see a banner when the wallet is low (under 100 CELO). `/api/cron/gas` clears anything stuck every 5 minutes.

**To turn it on** (Vercel):
- `GAS_WALLET_PRIVATE_KEY`: a new wallet holding only CELO, with no other job. A key already used for something else is refused.
- `CRON_SECRET` must be set for the clean-up job.
- Optional limits: `GAS_DAILY_CELO`, `GAS_DAILY_JOIN_CELO`, `GAS_PERSON_CELO`, `GAS_IP_PER_MINUTE`, `GAS_IP_PER_DAY`, `GAS_TRY_PER_MINUTE`, `GAS_MAX_GWEI`, `GAS_LOW_CELO`.

Code: `lib/gas/*` (browser), `lib/gasServer/*` (server; the storage rules are in `scripts.ts`), `components/admin/GasServerCard`, `app/api/gas/send`, `app/api/admin/gas`, `app/api/cron/gas`. Tests: `lib/gasServer/*.test.ts` and `e2e-chain/gasServer.test.ts`.

## 45. Paused players and the shared-connection warning

**A pause** (`/admin/paused`, `lib/bans`) covers a person's every linked wallet. In the app they can't claim, hide drops, pay, send or withdraw G$. They can still take back their own expired drops, and withdrawals already sent still finish. We can't freeze G$ that they move with a wallet outside GoodDrops.

Where it's enforced:
- **Claims:** `api/claim-proof` gives no proof.
- **Withdrawals:** `api/cashout` creates no order.
- **Paid by us:** both the Alchemy check (`api/sponsor/approve`) and our gas server (`lib/gasServer/pay`) refuse anything that moves G$ out.
- **Paid by the player:** the app asks `GET /api/paused` before sending (`refusePaused` in `lib/paused`, used by `useSponsoredWrite` and the switch-to-email page). An all-clear is kept for a minute. If the check can't be reached, the player isn't blocked.

`movesG` in `lib/paused` decides what counts as moving G$ out.

**Worth checking** (top of `/admin/paused`, with a count in the menu). Lists accounts that claimed 50 km or more apart, within an hour, on the same internet connection: the sign of one person faking GPS for several accounts. It only warns, because phone networks can put strangers on one connection.
- "Keeps happening": seen 3 separate times, or on 2 connections. Only these count in the menu.
- "Could be chance": anything less.
- "Looks fine" hides a warning until it happens again. Groups where everyone is paused aren't shown.

Connections are stored as a hash, never the address, with positions to about a kilometre, for two hours. Matches are used for 30 days. Code: `lib/sharedConnection` (rules), `lib/sharedConnectionStore`, `components/admin/SharedConnections`, `app/api/admin/connections`.

## 46. Finish your withdrawal

When a bank can't take a withdrawal, GoodCash returns the money to the player's wallet as digital dollars, which they can't use in GoodDrops. This sends it to a bank again with one tap.

**What players see:** "Finish your withdrawal" opens once per visit, after the app has settled, with the naira amount and the bank account. They can send it, change the account, or choose "Not now". It's also on the returned withdrawal in the Withdraw screen. We never mention dollars or tokens.

**Who sees it:** only people whose GoodDrops withdrawal came back. We don't look for dollars in wallets, because they could have come from anywhere. When GoodCash reports a withdrawal as refunded, we save a note for that wallet; opening the app reads that one note.

**How it works:** GoodCash's "send again" service (`/orders/:id/resend`) gives a one-time address, and the player's wallet pays it. GoodCash confirmed on 24 Dec 2026 that we can use it and that it won't change without notice; `sendAgain()` and `cameBack()` are coming to their SDK. Neither GoodCash nor GoodDrops charges a fee the second time. The smallest amount is about $0.52.

**Safety:**
- The server checks for an earlier payment before it sets up another, and one person can only do one at a time.
- We pay the network fee only if the payment matches one we set up: same wallet, address and amount.
- If we can't tell whether a payment went through, the app keeps checking and never sends again.
- If the amount drops by more than 2%, the player sees the new amount and must confirm.
- Paused players can't use it.

Code: `lib/resend` (rules), `lib/resendServer`, `app/api/cashout/returned`, `app/api/cashout/[id]/again`, `hooks/useFinishWithdrawal`, `components/cashout/FinishWithdrawal*`. Tests: `lib/resend.test.ts`.

## 47. Verification pages carry on by themselves

On `/renew` and in the renewal step of `/switch-to-email`, nobody has to tell us they've done their face scan. While the wallet isn't verified, the page checks every 5 seconds (only while it's on screen) and at once when they come back to it. As soon as the wallet is verified, the switch page opens the next step and the renew page takes them back to GoodDrops. A wallet that's already verified when it connects goes straight through.

Code: `lib/watchVerified` (with tests), `hooks/useWatchVerified`.

## 48. A second referral race

600,000 G$ at 4,500 G$ a friend (133 paid referrals). It unlocks at 3 referrals and pays automatically, like the race before it, whose 700,000 G$ ran out early.

- **Same dates as points race 2:** from 23 December, 9 am to the end of 3 January (Nigeria time). It was switched on after that start, so referrals made since points race 2 opened count in both. Older ones don't.
- **Paused referrers aren't paid.** Their unpaid referrals take no slot and don't show on the board. If the pause list can't be read, nothing is paid until it can.

Code: `lib/competitionReferral` (rule 5), `lib/seasonLineup`. Tests: `lib/competitionReferral.test.ts`.

## 49. Admin: Partners (who our partner apps bring us)

`/admin/partners` (password-gated, read only) shows the people who come from GoodBuildIt, GoodCash and Moonshard, and what they do here. New partners added to `lib/partner` appear on their own.

- **Who counts:** anyone signed in with "Continue with <partner>", and anyone who opened the partner's link and signed in another way. People are identity roots, so two wallets of one person count once.
- **New to GoodDrops** means their first drop ever was with the partner's wallet (or after arriving through the link). It reads drop history, so it is right for people who joined before this page existed.
- **Already played before** and **signed in but never played** are shown apart, with who came back on a second day, face checks, friends they've brought, and a 14-day chart.
- **Someone who signed in before 2 January 2027** appears the next time they open GoodDrops.
- **Signing in, 7 days:** taps, emails entered, successes, cancels and failures per partner. Three or more failures with no success shows a warning: their Magic dashboard probably doesn't allow our site.
- **Partner link** (`gooddrops.xyz/?via=goodbuild`): opens that partner's sign-in for someone new on the device. It never changes how a returning player signs in.
- **Copy an update to send:** totals only, no names or wallets.

**Cost:** a wallet is noted at most once a day per device, in one storage round trip. The report is one round trip plus names, reuses the drops and identities the leaderboard already built, and is kept for a minute. Counts are unsigned, so nothing may ever pay out from them.

Code: `lib/partnerStats` (the rules, tested), `lib/partnerStore`, `lib/partnerClient`, `components/PartnerRecorder`, `components/admin/PartnersBody`.
