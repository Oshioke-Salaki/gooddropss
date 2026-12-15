// What sponsors and admins can do to an always-on campaign, as one tested
// state machine. The API routes check who is asking (a signature for
// sponsors, the admin session for admins) and then call these.
//
//   pending  --admin approve-->  active  <--resume/pause-->  paused
//   pending  --admin reject-->   rejected --sponsor edits-->  pending
//   any but ended --sponsor withdraw / admin end--> ended (the engine refunds)
//
// A sponsor can't resume what an admin paused. Edits to what hunters see
// (name, description, colour, logo, areas) go back to review; edits to pace
// and budget apply straight away.

import { settingsDigest, validateSettings, type AonCampaign, type AonSettings, type AonStatus } from "@/lib/alwaysOn/config";
import { aonKeys, getCampaign, listCampaigns, saveCampaign, type Kv } from "@/lib/alwaysOn/store";

/** Campaigns a sponsor can have that aren't ended. */
export const OPEN_MAX = 5;

export type SponsorAction =
  | { action: "create"; settings: unknown }
  | { action: "update"; id: string; settings: unknown }
  | { action: "pause" | "resume" | "withdraw" | "share" | "unshare"; id: string };

export type AdminAction = { action: "approve" | "reject" | "pause" | "resume" | "end"; id: string; note?: string };

export type Result = { ok: true; campaign: AonCampaign; review: boolean } | { ok: false; status: number; error: string };

/** Fields hunters see: changing any sends the campaign back to review. */
function seenChanged(a: AonSettings, b: AonSettings): boolean {
  return a.name !== b.name || a.description !== b.description || a.color !== b.color || (a.logo ?? "") !== (b.logo ?? "")
    || JSON.stringify(a.areas) !== JSON.stringify(b.areas);
}

/** An unguessable link token: 16 random bytes, URL-safe. */
export function newShareToken(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return Buffer.from(b).toString("base64url");
}
export const SHARE_RE = /^[A-Za-z0-9_-]{22}$/;

export function newCampaignId(nowMs: number, rand: () => number = Math.random): string {
  return `aon${nowMs.toString(36)}${Math.floor(rand() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

/** The digest the sponsor signs for an action: settings for create/update, the campaign id otherwise. */
export function actionDigest(a: SponsorAction, bounds?: { minG: number; maxG: number }): string | { error: string } {
  if (a.action === "create" || a.action === "update") {
    const v = validateSettings(a.settings, bounds);
    return v.ok ? settingsDigest(v.settings) : { error: v.error };
  }
  return "none";
}

export async function sponsorAct(
  kv: Kv, sponsor: string, a: SponsorAction, nowS: number,
  opts: { bounds?: { minG: number; maxG: number }; newId?: string; newToken?: string } = {},
): Promise<Result> {
  const who = sponsor.toLowerCase();

  if (a.action === "create") {
    const v = validateSettings(a.settings, opts.bounds);
    if (!v.ok) return { ok: false, status: 400, error: v.error };
    const mine = await listCampaigns(kv, await kv.smembers<string[]>(aonKeys.byOwner(who)));
    if (mine.filter((c) => c.status !== "ended").length >= OPEN_MAX) {
      return { ok: false, status: 429, error: `You can run up to ${OPEN_MAX} always-on campaigns at once.` };
    }
    const c: AonCampaign = { ...v.settings, id: opts.newId ?? newCampaignId(nowS * 1000), sponsor: who, status: "pending", createdAt: nowS, updatedAt: nowS };
    await saveCampaign(kv, c);
    const p = kv.pipeline();
    p.sadd(aonKeys.index(), c.id).sadd(aonKeys.byOwner(who), c.id);
    await p.exec();
    return { ok: true, campaign: c, review: true };
  }

  const c = await getCampaign(kv, a.id);
  if (!c || c.sponsor !== who) return { ok: false, status: 404, error: "Campaign not found." };

  // Sharing the report works at any stage, ended included: that's when people want to show it.
  if (a.action === "share") {
    if (c.shareToken) return { ok: true, campaign: c, review: false };
    const token = opts.newToken ?? newShareToken();
    const next: AonCampaign = { ...c, shareToken: token, updatedAt: nowS };
    const p = kv.pipeline();
    p.set(aonKeys.share(token), c.id).set(aonKeys.campaign(c.id), next);
    await p.exec();
    return { ok: true, campaign: next, review: false };
  }
  if (a.action === "unshare") {
    if (!c.shareToken) return { ok: true, campaign: c, review: false };
    const next: AonCampaign = { ...c, updatedAt: nowS };
    delete next.shareToken;
    const p = kv.pipeline();
    p.del(aonKeys.share(c.shareToken)).set(aonKeys.campaign(c.id), next);
    await p.exec();
    return { ok: true, campaign: next, review: false };
  }

  if (c.status === "ended") return { ok: false, status: 409, error: "This campaign has ended." };

  let next: AonCampaign;
  let review = false;
  switch (a.action) {
    case "update": {
      const v = validateSettings(a.settings, opts.bounds);
      if (!v.ok) return { ok: false, status: 400, error: v.error };
      review = c.status === "pending" || c.status === "rejected" || seenChanged(c, v.settings);
      const status: AonStatus = review ? "pending" : c.status;
      next = { ...c, ...v.settings, status, updatedAt: nowS };
      if (review) { delete next.note; delete next.pausedBy; }
      if (!v.settings.logo) delete next.logo;
      break;
    }
    case "pause":
      if (c.status !== "active") return { ok: false, status: 409, error: "Only a running campaign can be paused." };
      next = { ...c, status: "paused", pausedBy: "sponsor", updatedAt: nowS };
      break;
    case "resume":
      if (c.status !== "paused") return { ok: false, status: 409, error: "This campaign isn't paused." };
      if (c.pausedBy === "admin") return { ok: false, status: 403, error: "GoodDrops paused this campaign. Contact us to restart it." };
      next = { ...c, status: "active", updatedAt: nowS };
      delete next.pausedBy;
      break;
    case "withdraw":
      next = { ...c, status: "ended", updatedAt: nowS };
      delete next.pausedBy;
      break;
  }
  await saveCampaign(kv, next);
  return { ok: true, campaign: next, review };
}

export async function adminAct(kv: Kv, a: AdminAction, nowS: number): Promise<Result> {
  const c = await getCampaign(kv, a.id);
  if (!c) return { ok: false, status: 404, error: "Campaign not found." };
  const note = a.note?.trim().slice(0, 280) || undefined;
  let next: AonCampaign;
  switch (a.action) {
    case "approve":
      if (c.status !== "pending") return { ok: false, status: 409, error: "Only a campaign waiting for review can be approved." };
      next = { ...c, status: "active", updatedAt: nowS };
      delete next.note; delete next.pausedBy;
      break;
    case "reject":
      if (c.status !== "pending") return { ok: false, status: 409, error: "Only a campaign waiting for review can be turned down." };
      if (!note) return { ok: false, status: 400, error: "Say why, so the sponsor can fix it." };
      next = { ...c, status: "rejected", note, updatedAt: nowS };
      break;
    case "pause":
      if (c.status !== "active") return { ok: false, status: 409, error: "Only a running campaign can be paused." };
      next = { ...c, status: "paused", pausedBy: "admin", ...(note ? { note } : {}), updatedAt: nowS };
      break;
    case "resume":
      if (c.status !== "paused") return { ok: false, status: 409, error: "This campaign isn't paused." };
      next = { ...c, status: "active", updatedAt: nowS };
      delete next.pausedBy; delete next.note;
      break;
    case "end":
      if (c.status === "ended") return { ok: false, status: 409, error: "Already ended." };
      next = { ...c, status: "ended", ...(note ? { note } : {}), updatedAt: nowS };
      delete next.pausedBy;
      break;
  }
  await saveCampaign(kv, next);
  return { ok: true, campaign: next, review: false };
}
