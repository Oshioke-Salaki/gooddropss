import { NextRequest, NextResponse, after } from "next/server";
import { createPublicClient, http } from "viem";
import { signClaimProof } from "@/lib/claimProof";
import { eventClaimGate, eventIdOf, hostsOf, type GdEvent } from "@/lib/events";
import { eventSlot } from "@/lib/eventCap";
import { eventForHint } from "@/lib/eventStore";
import { celo } from "viem/chains";
import { GOOD_DROPS_ADDRESS, GOOD_DROPS_ABI } from "@/lib/contracts";
import { getRedis, keys } from "@/lib/redis";
import { parseDropHint, isWelcomeHint } from "@/lib/utils";
import type { WelcomeDropRecord } from "@/lib/welcome";
import { parseCashbackHint, type CashbackItem } from "@/lib/cashback/config";
import { cbKeys } from "@/lib/cashback/store";
import { AON_SEEDER } from "@/lib/alwaysOn/address";
import { normalizePk } from "@/lib/pk";
import { resolveIdentityRoot } from "@/lib/identityRoot";
import { antispoofMode, connectionIsFarAway, evaluateSpoofSignals, FAR_CONNECTION_MESSAGE, travelIsPlausible, type SpoofFlag } from "@/lib/antispoof";
import { isBanned, BANNED_MESSAGE } from "@/lib/bans";
import { noteClaim } from "@/lib/sharedConnectionStore";
import {
  hashAnswer, hashesEqual,
  RIDDLE_LOCK_SECONDS, RIDDLE_MAX_TRIES, RIDDLE_TRY_WINDOW_S,
  type RiddleRecord,
} from "@/lib/riddles";

export const runtime = "nodejs";

const PROOF_TTL_S    = 90;   // proof expires after 90 seconds
const CLAIM_RADIUS_M = 100;  // must be within 100m of the drop
// Travel limits between claims live in lib/antispoof (travelIsPlausible).

const onChainClient = createPublicClient({
  chain: celo,
  transport: http("https://forno.celo.org"),
});

function haversineMetres(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getClientIp(req: NextRequest): string {
  // x-real-ip is set by Vercel's infrastructure and cannot be injected by the client.
  // x-forwarded-for is checked second because a client can pre-set it to spoof a local IP
  // and bypass the geolocation check entirely.
  return (
    req.headers.get("x-real-ip") ??
    req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ??
    "127.0.0.1"
  );
}

// POST /api/claim-proof
// Body: { dropId, claimer, userLat, userLng, privateToken?, answer? }
// Returns: { deadline, sig }
//
// Checks (in order):
//   1. Drop coordinates fetched from blockchain — client cannot spoof them
//   2. Haversine distance: user must be within CLAIM_RADIUS_M of the drop
//   3. Velocity check: implied travel speed since last claim must be < MAX_SPEED_KMH
//   4. IP geolocation: IP must be within MAX_IP_DIST_KM of reported GPS; VPNs rejected
//   5. Riddle: if the drop is riddle-locked, the answer must be right — and the
//      first hunter to answer correctly holds an exclusive claim for 10 minutes
//
// This route is the ONLY thing that can authorise a claim (the contract's
// gpsRequired = true means claimWithProof only accepts a signature from gpsSigner),
// so every rule above is enforced simply by refusing to sign.
export async function POST(req: NextRequest) {
  try {
    const { dropId, claimer, userLat, userLng, privateToken, answer, accuracy, fixAgeMs } = await req.json();

    if (
      typeof dropId  !== "string" || !dropId  ||
      typeof claimer !== "string" || !claimer ||
      typeof userLat !== "number" || typeof userLng !== "number"
    ) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    const signerKey = normalizePk(process.env.GPS_SIGNER_KEY);
    if (!signerKey) {
      return NextResponse.json({ error: "GPS signing not configured" }, { status: 503 });
    }

    // ── 1. Fetch drop from blockchain ────────────────────────────────────────
    const drop = await onChainClient.readContract({
      address:      GOOD_DROPS_ADDRESS,
      abi:          GOOD_DROPS_ABI,
      functionName: "getDrop",
      args:         [BigInt(dropId)],
    });

    if (!drop || drop.dropper === "0x0000000000000000000000000000000000000000") {
      return NextResponse.json({ error: "Drop not found" }, { status: 404 });
    }

    // ── 1b. Event lock ───────────────────────────────────────────────────────
    // Organizers can load drops before their event; those stay unclaimable
    // until it starts. The tag is read from the chain, so it can't be dropped
    // by the client. If we can't look the event up, refuse rather than risk
    // releasing drops early.
    // The event a host's drop belongs to; its per-person limit applies below.
    let dropEvent: GdEvent | null = null;
    if (eventIdOf(drop.hint)) {
      const r = getRedis();
      if (!r) return NextResponse.json({ error: "Couldn't check this drop's event — try again in a moment." }, { status: 503 });
      const ev = await eventForHint(r, drop.hint);
      const gate = eventClaimGate(ev, drop.dropper, Math.floor(Date.now() / 1000));
      if (gate.locked) {
        return NextResponse.json({ error: gate.reason, code: "event-locked", startsAt: gate.startsAt }, { status: 403 });
      }
      if (ev && ev.status === "approved" && hostsOf(ev).has(drop.dropper.toLowerCase())) dropEvent = ev;
    }

    // ── 2. Resolve real drop coordinates ────────────────────────────────────
    // Private drops store (0,0) on-chain. Real coords live in Redis behind a token.
    let dropLat: number;
    let dropLng: number;

    const isPrivateDrop = drop.lat === 0 && drop.lng === 0;
    // ── 2a. Shop cashback ────────────────────────────────────────────────────
    // Hidden by the seeding wallet for the ONE person who paid the shop. The
    // [P:][K:…] tag is on-chain, so a cashback drop is recognised even with Redis
    // down, and then we refuse (fail closed). Collectable at the shop, from the
    // next day (lib/cashback).
    const cashback = parseCashbackHint(drop.hint);
    if (cashback) {
      if (!AON_SEEDER || drop.dropper.toLowerCase() !== AON_SEEDER) {
        return NextResponse.json({ error: "This cashback can't be collected." }, { status: 409 });
      }
      const r = getRedis();
      if (!r) return NextResponse.json({ error: "Couldn't check this cashback right now. Try again in a moment." }, { status: 503 });
      const [item, linked] = await Promise.all([
        r.get<CashbackItem>(cbKeys.item(cashback.key)),
        r.get<string | number>(cbKeys.byDrop(BigInt(dropId).toString())),
      ]);
      if (!item || String(linked ?? "") !== cashback.key) {
        return NextResponse.json({ error: "This cashback can't be collected." }, { status: 409 });
      }
      const meRoot = (await resolveIdentityRoot(claimer.toLowerCase())).toLowerCase();
      if (claimer.toLowerCase() !== item.wallet && meRoot !== item.root) {
        return NextResponse.json({ error: "This cashback is for the customer who paid." }, { status: 403 });
      }
      if (Date.now() / 1000 < item.availableAt) {
        return NextResponse.json(
          { error: "Your cashback is ready from tomorrow. Come back to the shop to collect it.", code: "cashback-early", availableAt: item.availableAt },
          { status: 403 },
        );
      }
      dropLat = item.lat;
      dropLng = item.lng;
    } else if (isWelcomeHint(drop.hint)) {
      const r = getRedis();
      if (!r) return NextResponse.json({ error: "Couldn't check this chest right now. Try again in a moment." }, { status: 503 });
      const chest = await r.get<WelcomeDropRecord>(keys.welcomeDrop(BigInt(dropId).toString()));
      if (!chest) return NextResponse.json({ error: "This chest can't be opened." }, { status: 409 });
      const me = claimer.toLowerCase();
      const meRoot = (await resolveIdentityRoot(me)).toLowerCase();
      if (me !== chest.wallet && meRoot !== chest.root) {
        return NextResponse.json({ error: "This chest was hidden for someone else." }, { status: 403 });
      }
      dropLat = chest.lat;
      dropLng = chest.lng;
    } else if (isPrivateDrop) {
      if (!privateToken || typeof privateToken !== "string") {
        return NextResponse.json({ error: "Private drop token required" }, { status: 403 });
      }
      const redis = getRedis();
      if (!redis) {
        return NextResponse.json({ error: "Storage unavailable" }, { status: 503 });
      }
      const record = await redis.get<{ lat: number; lng: number }>(keys.privateDrop(privateToken));
      if (!record) {
        return NextResponse.json({ error: "Invalid or expired private drop token" }, { status: 403 });
      }
      dropLat = record.lat;
      dropLng = record.lng;
    } else {
      dropLat = Number(drop.lat) / 1e6;
      dropLng = Number(drop.lng) / 1e6;
    }

    // ── 3. Proximity check ───────────────────────────────────────────────────
    const distanceM = haversineMetres(userLat, userLng, dropLat, dropLng);
    if (distanceM > CLAIM_RADIUS_M) {
      return NextResponse.json(
        { error: "Too far from drop", distance: Math.round(distanceM) },
        { status: 403 },
      );
    }

    // ── 4. Velocity check ────────────────────────────────────────────────────
    // Keyed by IDENTITY ROOT, not wallet: a person's linked wallets share one
    // movement history, so switching wallets can't reset the speed limit.
    const redis = getRedis();
    const root = (await resolveIdentityRoot(claimer)).toLowerCase();
    // Paused players (proven GPS faking) can't claim, on any linked wallet.
    if (await isBanned(redis, root)) {
      return NextResponse.json({ error: BANNED_MESSAGE, code: "paused" }, { status: 403 });
    }
    if (redis) {
      const velocityKey = keys.velocity(root);
      const last = await redis.get<{ lat: number; lng: number; ts: number }>(velocityKey);
      if (last) {
        const elapsedS = Date.now() / 1000 - last.ts;
        const travelKm = haversineMetres(last.lat, last.lng, userLat, userLng) / 1000;
        if (!travelIsPlausible(travelKm, elapsedS)) {
          const impliedSpeed = elapsedS > 0 ? travelKm / (elapsedS / 3600) : Infinity;
          return NextResponse.json(
            { error: "Impossible travel detected", impliedSpeedKmh: Math.round(impliedSpeed) },
            { status: 403 },
          );
        }
      }
    }

    // ── 5. IP / device plausibility (mode-gated: off | shadow | enforce) ─────
    // Presence is the product — a claim proof is only worth what these checks
    // make it worth. Shadow mode evaluates + logs but never blocks, so we can
    // watch false-positive rates in /admin/health before flipping to enforce.
    const mode = antispoofMode();
    const ip = getClientIp(req);
    const isLocalIp = ip === "127.0.0.1" || ip === "::1" || ip.startsWith("192.168.") || ip.startsWith("10.");
    if (mode !== "off" && !isLocalIp) {
      let ipDistanceKm: number | null = null;
      let proxyOrHosting = false;

      // Vercel's edge geo headers: free, instant, can't be set by the client.
      const vLat = parseFloat(req.headers.get("x-vercel-ip-latitude") ?? "");
      const vLng = parseFloat(req.headers.get("x-vercel-ip-longitude") ?? "");
      if (Number.isFinite(vLat) && Number.isFinite(vLng)) {
        ipDistanceKm = haversineMetres(vLat, vLng, userLat, userLng) / 1000;
      }

      // ip-api adds proxy/datacenter detection (Vercel headers don't). Optional:
      // a timeout or failure downgrades the check, never blocks the claim.
      try {
        const geoRes = await fetch(
          `http://ip-api.com/json/${ip}?fields=status,lat,lon,proxy,hosting`,
          { signal: AbortSignal.timeout(2500) },
        );
        if (geoRes.ok) {
          const geo = await geoRes.json();
          if (geo.status === "success") {
            proxyOrHosting = !!(geo.proxy || geo.hosting);
            if (ipDistanceKm === null && Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) {
              ipDistanceKm = haversineMetres(geo.lat, geo.lon, userLat, userLng) / 1000;
            }
          }
        }
      } catch {
        console.warn("[claim-proof] ip-api unavailable for", ip);
      }

      const verdict = evaluateSpoofSignals({
        ipDistanceKm,
        proxyOrHosting,
        accuracyM: typeof accuracy === "number" && Number.isFinite(accuracy) ? accuracy : null,
        fixAgeMs:  typeof fixAgeMs === "number" && Number.isFinite(fixAgeMs) ? fixAgeMs : null,
      });

      const farAway = connectionIsFarAway(ipDistanceKm);
      if (verdict.suspicious && redis) {
        const flag: SpoofFlag = {
          ts: Math.floor(Date.now() / 1000),
          dropId, claimer: claimer.toLowerCase(), root, ip,
          mode, blocked: (mode === "enforce" && verdict.block) || farAway,
          reasons: verdict.reasons,
        };
        // Fire-and-forget audit trail, capped at the last 500 flags.
        redis.lpush(keys.spoofFlags(), JSON.stringify(flag))
          .then(() => redis.ltrim(keys.spoofFlags(), 0, 499))
          .catch(() => {});
      }

      if (farAway) {
        return NextResponse.json({ error: FAR_CONNECTION_MESSAGE, code: "far_connection" }, { status: 403 });
      }
      if (mode === "enforce" && verdict.block) {
        return NextResponse.json(
          { error: verdict.userMessage ?? "This claim looks spoofed — move closer and try again." },
          { status: 403 },
        );
      }
    }

    // ── 5b. Event per-person limit ───────────────────────────────────────────
    // Checked here, before a riddle can be reserved, and the slot is only taken
    // right before signing, so a failed check above never uses one up.
    const capOpts = {
      readDrop: async (id: string) => {
        const d = await onChainClient.readContract({
          address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, functionName: "getDrop", args: [BigInt(id)],
        });
        return { claimed: Number(d.status) === 1, claimer: d.claimer };
      },
      rootOf: (a: string) => resolveIdentityRoot(a),
    };
    if (dropEvent) {
      if (!redis) return NextResponse.json({ error: "Couldn't check this drop's event — try again in a moment." }, { status: 503 });
      const capErr = await eventSlot(redis, dropEvent, root, BigInt(dropId).toString(), { ...capOpts, reserve: false });
      if (capErr) return NextResponse.json({ error: capErr, code: "event-cap" }, { status: 403 });
    }

    // ── 6. Riddle gate ───────────────────────────────────────────────────────
    // The [R] marker lives on-chain, so a riddle drop is recognisable even if
    // Redis is down — in which case we fail CLOSED (503) rather than sign a proof
    // that skips the riddle entirely.
    if (parseDropHint(drop.hint).hasRiddle) {
      if (!redis) {
        return NextResponse.json(
          { error: "Riddle drops are temporarily unavailable — try again shortly" },
          { status: 503 },
        );
      }

      const riddle = await redis.get<RiddleRecord>(keys.riddle(dropId));
      if (!riddle) {
        // Marked as riddle-locked on-chain but no riddle stored: the dropper
        // abandoned the flow after createDrop. Refuse rather than guess.
        return NextResponse.json(
          { error: "This drop's riddle is missing — it can't be claimed" },
          { status: 409 },
        );
      }

      const me     = (claimer as string).toLowerCase();
      const holder = await redis.get<string>(keys.riddleLock(dropId));

      if (holder && holder !== me) {
        return NextResponse.json(
          { error: "Someone else solved this riddle first — they have a few minutes to claim it." },
          { status: 403 },
        );
      }

      // If we already hold the lock, the riddle is behind us: don't make the
      // hunter re-answer just because their first transaction failed.
      if (!holder) {
        if (typeof answer !== "string" || !answer.trim()) {
          return NextResponse.json({ error: "Answer the riddle to claim this drop" }, { status: 403 });
        }

        // Throttle guessing. The hunter must already be within 100m and be a
        // verified human to get here, but the answer space is small.
        const triesKey = keys.riddleTries(dropId, me);
        const tries    = await redis.incr(triesKey);
        if (tries === 1) await redis.expire(triesKey, RIDDLE_TRY_WINDOW_S);
        if (tries > RIDDLE_MAX_TRIES) {
          return NextResponse.json(
            { error: "Too many wrong answers — wait a minute and try again." },
            { status: 429 },
          );
        }

        const given = await hashAnswer(answer, riddle.salt);
        if (!hashesEqual(given, riddle.answerHash)) {
          return NextResponse.json(
            { error: "Not quite — that's not the answer.", wrongAnswer: true },
            { status: 403 },
          );
        }

        // Correct. Take the exclusive reservation. NX makes this atomic, so two
        // hunters answering in the same instant can't both win.
        const won = await redis.set(keys.riddleLock(dropId), me, {
          nx: true,
          ex: RIDDLE_LOCK_SECONDS,
        });
        if (won === null) {
          const nowHolder = await redis.get<string>(keys.riddleLock(dropId));
          if (nowHolder !== me) {
            return NextResponse.json(
              { error: "Someone else solved this riddle first — by seconds!" },
              { status: 403 },
            );
          }
        }
      }
    }

    // ── 6b. Merchant task gate ───────────────────────────────────────────────
    // [T:spotId] lives on-chain, so a task drop is recognisable even if Redis is
    // down — fail CLOSED rather than sign a proof that skips merchant approval.
    if (parseDropHint(drop.hint).taskMerchantId) {
      if (!redis) {
        return NextResponse.json(
          { error: "Task drops are temporarily unavailable — try again shortly" },
          { status: 503 },
        );
      }
      const approved = await redis.get(keys.taskApproval(dropId, root));
      if (!approved) {
        return NextResponse.json(
          { error: "Do the task, then have the merchant scan your QR to unlock this drop." },
          { status: 403 },
        );
      }
      // Leave the approval in place — its TTL expires it. If the on-chain claim
      // tx fails, the hunter can retry within the window without re-scanning; the
      // contract enforces one claim per drop, so this can't double-reward.
    }

    // Take the slot last, once every other check has passed.
    if (dropEvent && redis) {
      const capErr = await eventSlot(redis, dropEvent, root, BigInt(dropId).toString(), { ...capOpts, reserve: true });
      if (capErr) return NextResponse.json({ error: capErr, code: "event-cap" }, { status: 403 });
    }

    // ── 7. Sign the proof ────────────────────────────────────────────────────
    const deadline = Math.floor(Date.now() / 1000) + PROOF_TTL_S;

    const sig = await signClaimProof(signerKey, BigInt(dropId), claimer as `0x${string}`, BigInt(deadline));

    // Store position for future velocity checks (fire-and-forget, root-keyed)
    const nowS = Math.floor(Date.now() / 1000);
    if (redis) {
      redis
        .set(keys.velocity(root), { lat: userLat, lng: userLng, ts: nowS }, { ex: 48 * 3600 })
        .catch(() => {});

      // Several accounts, one connection, far apart? Warns an admin, never blocks.
      if (!isLocalIp) after(() => noteClaim(redis, ip, { root, lat: userLat, lng: userLng, t: nowS }).catch(() => {}));

      // Presence ledger — the substrate for badges/sets/the future presence API.
      // One entry per signed proof, identity-scoped, coords coarsened to ~110m
      // (same privacy standard as the heatmap). Capped to the last 500 entries.
      const entry = JSON.stringify({
        dropId,
        lat: Math.round(userLat * 1000) / 1000,
        lng: Math.round(userLng * 1000) / 1000,
        ts: nowS,
      });
      redis
        .zadd(keys.presence(root), { score: nowS, member: entry })
        .then(() => redis.zremrangebyrank(keys.presence(root), 0, -501))
        .catch(() => {});
    }

    return NextResponse.json({ deadline, sig });
  } catch (e) {
    console.error("[claim-proof]", e);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
