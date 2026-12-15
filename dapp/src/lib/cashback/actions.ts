// A shop owner's cashback actions, and an admin's. Signed like always-on
// actions (lib/alwaysOn/auth): bound to the action, shop, exact settings and
// time; good for 10 minutes and only once.

import { keccak256, toBytes, type Hex } from "viem";
import { aonKeys, type Kv } from "@/lib/alwaysOn/store";
import { SIG_WINDOW_MS } from "@/lib/alwaysOn/auth";
import { cashbackMessage, validateCashback, type CashbackAction, type CashbackOffer } from "@/lib/cashback/config";
import { cbKeys, getOffer } from "@/lib/cashback/store";

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
type Verify = (a: { address: Hex; message: string; signature: Hex }) => Promise<boolean>;

export async function verifyCashbackSignature(
  kv: Kv,
  args: { address: unknown; signature: unknown; timestamp: unknown; action: CashbackAction; spotId: string; digest: string },
  verify: Verify,
  nowMs = Date.now(),
): Promise<string | null> {
  const { address, signature, timestamp } = args;
  if (typeof address !== "string" || !ADDR_RE.test(address)) return "Sign in first.";
  if (typeof signature !== "string" || !signature.startsWith("0x")) return "Couldn't confirm it's you. Please try again.";
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return "Missing timestamp.";
  if (Math.abs(nowMs - timestamp) > SIG_WINDOW_MS) return "That took too long. Please try again.";
  let ok = false;
  try {
    ok = await verify({ address: address as Hex, message: cashbackMessage(args.action, args.spotId, timestamp, args.digest), signature: signature as Hex });
  } catch { ok = false; }
  if (!ok) return "Couldn't confirm it's you. Please try again.";
  const used = await kv.set(aonKeys.sigUsed(keccak256(toBytes(signature)).slice(2, 34)), "1", { nx: true, ex: Math.ceil((SIG_WINDOW_MS * 2) / 1000) });
  if (used === null) return "That request was already submitted.";
  return null;
}

export type OwnerAct =
  | { action: "save"; settings: unknown }
  | { action: "pause" | "resume" | "end" };

export type ActResult = { ok: true; offer: CashbackOffer } | { ok: false; status: number; error: string };

/**
 * Apply an owner's action. `spot` is the shop as stored; the caller has already
 * checked the signature came from `owner`.
 */
export async function ownerAct(
  kv: Kv,
  a: OwnerAct,
  ctx: { owner: string; spot: { id: string; name: string; ownerAddress: string; status?: string }; nowS: number },
): Promise<ActResult> {
  const owner = ctx.owner.toLowerCase();
  if (ctx.spot.ownerAddress.toLowerCase() !== owner) return { ok: false, status: 403, error: "Only the shop's owner can change its cashback." };
  const live = !ctx.spot.status || ctx.spot.status === "active";
  const cur = await getOffer(kv, ctx.spot.id);

  if (a.action === "save") {
    if (!live) return { ok: false, status: 409, error: "Your shop must be live on the map to offer cashback." };
    const v = validateCashback(a.settings);
    if (!v.ok) return { ok: false, status: 400, error: v.error };
    const adminPaused = cur?.status === "paused" && cur.pausedBy === "admin";
    const next: CashbackOffer = {
      ...v.settings, spotId: ctx.spot.id, owner, shopName: ctx.spot.name,
      status: adminPaused ? "paused" : cur?.status === "paused" ? "paused" : "active",
      createdAt: cur && cur.status !== "ended" ? cur.createdAt : ctx.nowS, updatedAt: ctx.nowS,
      ...(adminPaused ? { pausedBy: "admin" as const } : cur?.status === "paused" ? { pausedBy: "owner" as const } : {}),
    };
    const p = kv.pipeline();
    p.set(cbKeys.offer(ctx.spot.id), next);
    p.sadd(cbKeys.index(), ctx.spot.id);
    await p.exec();
    return { ok: true, offer: next };
  }

  if (!cur || cur.status === "ended") return { ok: false, status: 404, error: "This shop has no cashback running." };
  let next: CashbackOffer;
  if (a.action === "pause") {
    if (cur.status === "paused") return { ok: true, offer: cur };
    next = { ...cur, status: "paused", pausedBy: "owner", updatedAt: ctx.nowS };
  } else if (a.action === "resume") {
    if (cur.status === "active") return { ok: true, offer: cur };
    if (cur.pausedBy === "admin") return { ok: false, status: 403, error: "Our team paused your cashback. Contact us to turn it back on." };
    if (!live) return { ok: false, status: 409, error: "Your shop must be live on the map to offer cashback." };
    next = { ...cur, status: "active", updatedAt: ctx.nowS };
    delete next.pausedBy;
  } else {
    next = { ...cur, status: "ended", updatedAt: ctx.nowS };
    delete next.pausedBy;
  }
  await kv.set(cbKeys.offer(ctx.spot.id), next);
  return { ok: true, offer: next };
}

/** An admin can pause, resume or end any shop's cashback. */
export async function adminAct(kv: Kv, spotId: string, action: "pause" | "resume" | "end", nowS: number): Promise<ActResult> {
  const cur = await getOffer(kv, spotId);
  if (!cur || cur.status === "ended") return { ok: false, status: 404, error: "No cashback running for this shop." };
  const next: CashbackOffer = { ...cur, updatedAt: nowS };
  if (action === "pause") { next.status = "paused"; next.pausedBy = "admin"; }
  else if (action === "resume") { next.status = "active"; delete next.pausedBy; }
  else { next.status = "ended"; delete next.pausedBy; }
  await kv.set(cbKeys.offer(spotId), next);
  return { ok: true, offer: next };
}
