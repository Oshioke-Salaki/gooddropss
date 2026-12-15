"use client";
// Always-on sponsored drops: the sponsor's side.
//
// What a sponsor worries about, and where this screen answers it:
//   "Is my money safe?"      G$ stays in their wallet behind a spending limit they set;
//                            every G$ is shown as found / on the map / waiting / not used.
//   "What will it cost?"     live estimate while they type; they only pay for drops found.
//   "Is it working?"         a plain status line, today's progress and an activity feed.
//   "What do I do next?"     one next step per state, never a dead end.
//   Wallet prompts           a line before each saying what it does (signing moves nothing).
//   Losing work              the draft is kept on this device until it's submitted.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSignMessage } from "wagmi";
import {
  AlertCircle, ArrowLeft, BarChart3, Check, CheckCircle2, ChevronRight, Clock, Copy, Info, Link2, Loader2, LocateFixed, MapPin, Pause, Play, Plus, RotateCw, ShieldCheck, Trash2, Wallet, X,
} from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { CampaignDisc } from "@/components/CampaignDisc";
import { Skeleton } from "@/app/leaderboard/components/Skeleton";
import { publicClient } from "@/lib/publicClient";
import { ERC20_ABI, G_TOKEN_ADDRESS } from "@/lib/contracts";
import { useSponsoredWrite } from "@/lib/useSponsoredWrite";
import { confirmTx } from "@/lib/txOutcome";
import { track } from "@/lib/analytics";
import { CITIES } from "@/lib/cities";
import {
  DEFAULTS, LIMITS, aonMessage, estimate, resolveArea, settingsDigest, validateSettings,
  type AonAction, type AonCampaign, type AonSettings, type AreaSpec,
} from "@/lib/alwaysOn/config";
import { LOG_TEXT, statusLine, type AonView } from "@/lib/alwaysOn/view";
import type { AonReport } from "@/lib/alwaysOn/report";
import { ImpactReport } from "@/components/alwaysOn/ImpactReport";
import type { Campaign } from "@/types";

const CARD = "bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A]";
const PRIMARY =
  "h-12 px-5 rounded-full bg-brand text-white text-sm/none flex items-center justify-center gap-2 cursor-pointer " +
  "motion-safe:transition-colors hover:bg-brand/90 disabled:bg-[#A4A4A4] disabled:cursor-not-allowed whitespace-nowrap";
const SECONDARY =
  "h-11 px-4 rounded-full border border-line bg-white text-sm/none text-heading flex items-center justify-center gap-2 " +
  "cursor-pointer motion-safe:transition-colors hover:bg-surface whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed";
const FIELD =
  "w-full h-12 rounded-full bg-surface px-5 text-base/none text-heading placeholder:text-nav-muted " +
  "border border-transparent outline-none focus:border-brand motion-safe:transition-colors";
const COLORS = ["#2727E2", "#BFFD00", "#FF6400", "#00CFFF", "#FFD700", "#FF3B6B"];
const DAY_LABELS = [
  { v: 1, s: "Mon" }, { v: 2, s: "Tue" }, { v: 3, s: "Wed" }, { v: 4, s: "Thu" }, { v: 5, s: "Fri" }, { v: 6, s: "Sat" }, { v: 0, s: "Sun" },
];
const RADII = [500, 1000, 2000, 3000, 5000];
const WEI = 10n ** 18n;

const fmt = (n: number) => `${Math.round(n).toLocaleString("en")} G$`;
const hourLabel = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
const asCampaign = (c: Pick<AonCampaign, "id" | "name" | "description" | "color" | "logo" | "sponsor" | "createdAt">): Campaign => ({
  id: c.id, name: c.name || "?", description: c.description, color: c.color, logo: c.logo, ownerAddress: c.sponsor, createdAt: c.createdAt,
});
function ago(s: number): string {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - s);
  if (d < 90) return "just now";
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86_400) return `${Math.round(d / 3600)} h ago`;
  return new Date(s * 1000).toLocaleDateString("en", { month: "short", day: "numeric" });
}
/** What still has to come from the sponsor's wallet for a campaign: budget not yet used or already moved in. */
const stillNeededG = (v: AonView) => (["pending", "active", "paused"].includes(v.campaign.status) ? Math.max(0, v.money.leftG - v.money.heldG) : 0);
const wordsFor = (e: unknown) => {
  const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? "";
  return /reject|denied|cancel/i.test(m) ? "You cancelled in your wallet. Nothing changed." : "That didn't go through. Please try again.";
};

type Tone = "ok" | "err" | "warn" | "info";
interface Msg { tone: Tone; text: string }
const TONE: Record<Tone, string> = {
  ok: "bg-[#E7F7EF] text-[#0E6B43]",
  err: "bg-danger/10 text-[#B3261E]",
  warn: "bg-[#FFF4E5] text-[#8A4B00]",
  info: "bg-brand-soft text-brand",
};
/** One look for every message: success, failure, warning or a heads-up. Errors interrupt screen readers; the rest wait. */
function Notice({ tone, children, action, className = "" }: { tone: Tone; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "info" ? Info : AlertCircle;
  return (
    <div role={tone === "err" ? "alert" : "status"} className={`flex items-start gap-3 rounded-2xl px-4 py-3 text-sm/[140%] ${TONE[tone]} ${className}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
function RetryLink({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} className="flex shrink-0 cursor-pointer items-center gap-1.5 text-sm/[140%] underline underline-offset-2 disabled:opacity-60">
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCw className="h-3.5 w-3.5" strokeWidth={2} />} Try again
    </button>
  );
}

// ── Data ──────────────────────────────────────────────────────────────────────

interface Funds { allowanceG: number; balanceG: number }

function useAlwaysOn(address: string | undefined) {
  const [views, setViews] = useState<AonView[] | null>(null);
  const [seeder, setSeeder] = useState<string | null>(null);
  const [bounds, setBounds] = useState<{ minG: number; maxG: number }>({ minG: LIMITS.contractMinG, maxG: LIMITS.contractMaxG });
  const [funds, setFunds] = useState<Funds | null>(null);
  // Campaigns and the wallet are read separately so one failing never hides the other.
  const [err, setErr] = useState(false);
  const [fundsErr, setFundsErr] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    try {
      let j: { campaigns: AonView[]; seeder: string | null; bounds?: { minG: number; maxG: number } };
      try {
        j = await fetch(`/api/aon?owner=${address}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject()));
      } catch { setErr(true); return; }
      setErr(false);
      setViews(j.campaigns);
      setSeeder(j.seeder);
      if (j.bounds) setBounds(j.bounds);
      if (j.seeder) {
        try {
          const [a, b] = await Promise.all([
            publicClient.readContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "allowance", args: [address as `0x${string}`, j.seeder as `0x${string}`] }),
            publicClient.readContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "balanceOf", args: [address as `0x${string}`] }),
          ]);
          setFunds({ allowanceG: Number((a as bigint) / WEI), balanceG: Number((b as bigint) / WEI) });
          setFundsErr(false);
        } catch { setFundsErr(true); }
      }
    } finally { setLoading(false); }
  }, [address]);

  useEffect(() => { void load(); }, [load]);
  // Keep the status fresh while the page is open; the engine runs every 10 minutes.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  return { views, setViews, seeder, bounds, funds, fundsErr, err, loading, load };
}

/** Sign an action and send it. Returns the error text, or the saved view. */
function useAonAction(address: string | undefined) {
  const { signMessageAsync } = useSignMessage();
  return useCallback(async (action: AonAction, id: string | null, settings: AonSettings | null): Promise<{ view: AonView; review: boolean } | { error: string }> => {
    if (!address) return { error: "Sign in first." };
    const timestamp = Date.now();
    let signature: string;
    try {
      signature = await signMessageAsync({ message: aonMessage(action, id ?? "new", timestamp, settingsDigest(settings)) });
    } catch {
      return { error: "You didn't confirm in your wallet, so nothing changed." };
    }
    try {
      const r = await fetch("/api/aon", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, signature, timestamp, action, ...(id ? { id } : {}), ...(settings ? { settings } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      track("aon_action", { action, ok: r.ok });
      if (!r.ok) return { error: typeof j.error === "string" && j.error.length < 160 ? j.error : "That didn't save. Please try again." };
      return { view: j.campaign, review: !!j.review };
    } catch {
      return { error: "No connection. Nothing changed; try again when you're back online." };
    }
  }, [address, signMessageAsync]);
}

// ── Pieces ────────────────────────────────────────────────────────────────────

function StatusDot({ tone }: { tone: "good" | "wait" | "act" | "off" }) {
  const c = tone === "good" ? "bg-[#1DB954]" : tone === "wait" ? "bg-streak" : tone === "act" ? "bg-danger" : "bg-[#A4A4A4]";
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${c}`} aria-hidden />;
}

/** Where every G$ of the budget is. */
function MoneyBar({ v }: { v: AonView }) {
  const total = Math.max(1, v.campaign.totalBudgetG);
  const parts = [
    { label: "Found by hunters", g: v.money.spentG, cls: "bg-brand" },
    { label: "On the map", g: v.money.liveG, cls: "bg-brand/45" },
    { label: "Ready for today", g: v.money.heldG, cls: "bg-brand/20" },
    { label: "Not used yet", g: Math.max(0, v.money.leftG - v.money.heldG), cls: "bg-surface" },
  ];
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface" role="img"
        aria-label={parts.map((p) => `${p.label} ${fmt(p.g)}`).join(", ")}>
        {parts.map((p) => p.g > 0 && <span key={p.label} className={p.cls} style={{ width: `${(p.g / total) * 100}%` }} />)}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {parts.map((p) => (
          <div key={p.label} className="min-w-0">
            <dt className="flex items-center gap-2 text-xs/none text-nav-muted">
              <span className={`h-2 w-2 shrink-0 rounded-full ${p.cls === "bg-surface" ? "border border-[#D9D9D9] bg-white" : p.cls}`} aria-hidden />
              <span className="truncate">{p.label}</span>
            </dt>
            <dd className="mt-2 text-base/none text-heading tabular-nums">{fmt(p.g)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The one spending limit that covers all of a sponsor's campaigns. */
function FundingCard({ views, funds, fundsErr, loading, seeder, onApproved, onRetry, compact }: {
  views: AonView[]; funds: Funds | null; fundsErr: boolean; loading: boolean; seeder: string;
  onApproved: () => void; onRetry: () => void; compact?: boolean;
}) {
  const { writeContractAsync } = useSponsoredWrite();
  const needG = views.reduce((s, v) => s + stillNeededG(v), 0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  if (!needG && !(funds?.allowanceG) && !msg) return null;

  const enough = !!funds && funds.allowanceG >= needG;
  const raising = !!funds && funds.allowanceG > 0 && !enough;
  const shortWallet = !!funds && needG > 0 && funds.balanceG < Math.min(needG, funds.allowanceG || needG);

  async function approve() {
    setBusy(true); setMsg(null);
    try {
      const hash = await writeContractAsync({
        address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "approve", args: [seeder as `0x${string}`, BigInt(needG) * WEI],
      });
      await confirmTx(hash);
      track("aon_approved", { amountG: needG });
      setMsg({ tone: "ok", text: "Done. Your drops can go out." });
      onApproved();
    } catch (e) {
      setMsg({ tone: "err", text: wordsFor(e) });
    } finally { setBusy(false); }
  }

  return (
    <div className={`${CARD} p-5 sm:p-6`}>
      <div className="flex items-start gap-3">
        <span className={`flex h-11.5 w-11.5 shrink-0 items-center justify-center rounded-full ${enough ? "bg-surface text-heading" : "bg-brand-soft text-brand"}`}>
          {enough ? <ShieldCheck className="h-5 w-5" strokeWidth={1.75} /> : <Wallet className="h-5 w-5" strokeWidth={1.75} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base/none text-heading">{enough ? "Spending limit set" : raising ? "Raise your spending limit" : "Set a spending limit"}</p>
          <p className="mt-2 text-sm/[140%] text-nav-muted">
            {enough
              ? <>Up to {fmt(funds!.allowanceG)}. Your G$ stays in your wallet until drops go out.</>
              : raising
                ? <>Now {fmt(funds!.allowanceG)}. Your campaigns need {fmt(needG)}.</>
                : <>Your G$ stays in your wallet. We use only what each day needs.</>}
          </p>
          {funds && !shortWallet && <p className="mt-2 text-sm/[140%] text-nav-muted">Your wallet: {fmt(funds.balanceG)}</p>}
          {!funds && !fundsErr && (
            <p className="mt-2 flex items-center gap-2 text-sm/[140%] text-nav-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking your wallet</p>
          )}
        </div>
      </div>
      {fundsErr && !funds && (
        <Notice tone="err" className="mt-4" action={<RetryLink onClick={onRetry} busy={loading} />}>Couldn&apos;t check your wallet.</Notice>
      )}
      {shortWallet && (
        <Notice tone="warn" className="mt-4">
          Wallet: {fmt(funds!.balanceG)}. Drops pause when it&apos;s empty.
        </Notice>
      )}
      {!enough && (
        <div className={compact ? "mt-4" : "mt-5"}>
          <button type="button" onClick={approve} disabled={busy || !funds} className={`${PRIMARY} w-full sm:w-auto`}>
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Confirm in your wallet</> : <>Allow up to {fmt(needG)}</>}
          </button>
        </div>
      )}
      {msg && <Notice tone={msg.tone} className="mt-4">{msg.text}</Notice>}
    </div>
  );
}

// ── Form ──────────────────────────────────────────────────────────────────────

type Draft = Omit<AonSettings, "minDropG" | "maxDropG" | "dailyCapG" | "maxLive" | "dropHours" | "totalBudgetG"> & {
  minDropG: string; maxDropG: string; dailyCapG: string; maxLive: string; dropHours: string; totalBudgetG: string;
};
const toDraft = (s: AonSettings): Draft => ({
  ...s, minDropG: String(s.minDropG), maxDropG: String(s.maxDropG), dailyCapG: String(s.dailyCapG),
  maxLive: String(s.maxLive), dropHours: String(s.dropHours), totalBudgetG: String(s.totalBudgetG),
});
const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/[,\s]/g, "")));
const fromDraft = (d: Draft) => ({
  ...d, minDropG: num(d.minDropG), maxDropG: num(d.maxDropG), dailyCapG: num(d.dailyCapG),
  maxLive: num(d.maxLive), dropHours: num(d.dropHours), totalBudgetG: num(d.totalBudgetG),
});
const draftKey = (a: string) => `gd:aon:draft:${a.toLowerCase()}`;

function Label({ children, hint, htmlFor }: { children: React.ReactNode; hint?: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <label htmlFor={htmlFor} className="text-sm/none text-nav-muted">{children}</label>
      {hint && <span className="text-sm/none text-nav-active">{hint}</span>}
    </div>
  );
}

function GInput({ id, value, onChange, label }: { id: string; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <input id={id} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d,]/g, "").slice(0, 10))} className={`${FIELD} pr-12`} />
        <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-sm/none text-nav-muted">G$</span>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line pt-6 first:border-0 first:pt-0">
      <h3 className="mb-5 text-base/none text-heading">{title}</h3>
      <div className="flex flex-col gap-5">{children}</div>
    </section>
  );
}

function CampaignForm({ address, editing, bounds, onDone, onClose }: {
  address: string; editing: AonCampaign | null; bounds: { minG: number; maxG: number };
  onDone: (v: AonView, review: boolean) => void; onClose: () => void;
}) {
  const act = useAonAction(address);
  // A new campaign picks up where the sponsor left off on this device, and says so.
  const [start] = useState<{ d: Draft; restored: boolean }>(() => {
    if (editing) return { d: toDraft(editing), restored: false };
    try {
      const raw = localStorage.getItem(draftKey(address));
      if (raw) {
        const saved = { ...toDraft(DEFAULTS), ...JSON.parse(raw) } as Draft;
        if (JSON.stringify(saved) !== JSON.stringify(toDraft(DEFAULTS))) return { d: saved, restored: true };
      }
    } catch { /* private mode */ }
    return { d: toDraft(DEFAULTS), restored: false };
  });
  const [restored, setRestored] = useState(start.restored);
  const [d, setD] = useState<Draft>(start.d);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [touched, setTouched] = useState(false);
  const [locating, setLocating] = useState(false);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [pinName, setPinName] = useState("");
  const [pinR, setPinR] = useState(1000);

  // Keep a new campaign's draft on this device until it's submitted.
  useEffect(() => {
    if (editing) return;
    try { localStorage.setItem(draftKey(address), JSON.stringify(d)); } catch { /* full or private */ }
  }, [d, editing, address]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setD((x) => ({ ...x, [k]: v })); setErr(""); };
  const v = useMemo(() => validateSettings(fromDraft(d), bounds), [d, bounds]);
  const est = v.ok ? estimate(v.settings) : null;
  const reviewOnSave = !!editing && editing.status !== "pending" && editing.status !== "rejected" && v.ok && (
    v.settings.name !== editing.name || v.settings.description !== editing.description || v.settings.color !== editing.color
    || (v.settings.logo ?? "") !== (editing.logo ?? "") || JSON.stringify(v.settings.areas) !== JSON.stringify(editing.areas));

  const cityOn = (id: string) => d.areas.some((a) => a.kind === "city" && a.cityId === id);
  const toggleCity = (id: string) => set("areas", cityOn(id)
    ? d.areas.filter((a) => !(a.kind === "city" && a.cityId === id))
    : d.areas.length >= LIMITS.areasMax ? d.areas : [...d.areas, { kind: "city", cityId: id }]);
  const toggleDay = (n: number) => set("days", d.days.includes(n) ? d.days.filter((x) => x !== n) : [...d.days, n].sort());

  function locate() {
    setErr("");
    if (!navigator.geolocation) { setErr("This browser can't share your location. Pick a city instead."); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setPin({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }); setLocating(false); },
      () => { setLocating(false); setErr("Couldn't get your location. Allow location for this site, or pick a city instead."); },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }
  function addPin() {
    if (!pin || pinName.trim().length < LIMITS.labelMin || d.areas.length >= LIMITS.areasMax) return;
    set("areas", [...d.areas, { kind: "circle", lat: pin.lat, lng: pin.lng, radiusM: pinR, label: pinName.trim().slice(0, LIMITS.labelMax) }]);
    setPin(null); setPinName("");
  }

  async function submit() {
    setTouched(true);
    if (!v.ok) { setErr(v.error); return; }
    setBusy(true); setErr("");
    const r = await act(editing ? "update" : "create", editing?.id ?? null, v.settings);
    setBusy(false);
    if ("error" in r) { setErr(r.error); return; }
    if (!editing) { try { localStorage.removeItem(draftKey(address)); } catch { /* ignore */ } }
    onDone(r.view, r.review);
  }

  const areaChips = d.areas.map((a: AreaSpec, i) => {
    const r = resolveArea(a);
    return (
      <span key={i} className="flex h-10 items-center gap-2 rounded-full bg-brand-soft pl-4 pr-1.5 text-sm/none text-brand">
        <span className="max-w-[180px] truncate">{r?.label ?? "Area"}{a.kind === "circle" ? ` · ${a.radiusM >= 1000 ? `${a.radiusM / 1000} km` : `${a.radiusM} m`}` : ""}</span>
        <button type="button" aria-label={`Remove ${r?.label ?? "area"}`} onClick={() => set("areas", d.areas.filter((_, j) => j !== i))}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-white/70">
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </span>
    );
  });

  return (
    <Sheet title={editing ? "Edit campaign" : "New always-on campaign"} onClose={onClose} width={600} dismissible={!busy}>
      <form className="flex flex-col gap-6 pb-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {restored && (
          <Notice tone="info" action={
            <button type="button" className="shrink-0 cursor-pointer underline underline-offset-2"
              onClick={() => { setD(toDraft(DEFAULTS)); setRestored(false); setTouched(false); try { localStorage.removeItem(draftKey(address)); } catch { /* ignore */ } }}>
              Start over
            </button>
          }>Picked up where you left off.</Notice>
        )}
        <Section title="How hunters see it">
          <div>
            <Label htmlFor="aon-name" hint={`${d.name.length}/${LIMITS.nameMax}`}>Name</Label>
            <input id="aon-name" value={d.name} onChange={(e) => set("name", e.target.value.slice(0, LIMITS.nameMax))} placeholder="Mama Put Kitchen" className={FIELD} />
          </div>
          <div>
            <Label htmlFor="aon-desc" hint={`${d.description.length}/${LIMITS.descMax}`}>What hunters read when they find a drop</Label>
            <textarea id="aon-desc" rows={3} value={d.description} onChange={(e) => set("description", e.target.value.slice(0, LIMITS.descMax))}
              placeholder="Fresh jollof every day on Ahmadu Bello Way. Show this drop for 10% off."
              className="w-full resize-none rounded-3xl border border-transparent bg-surface px-5 py-4 text-base/[140%] text-heading placeholder:text-nav-muted outline-none focus:border-brand" />
          </div>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end">
            <div>
              <Label>Colour on the map</Label>
              <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Colour on the map">
                {COLORS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={d.color === c} aria-label={c} onClick={() => set("color", c)}
                    className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full ${d.color === c ? "ring-2 ring-brand ring-offset-2" : "hover:ring-2 hover:ring-line"}`}
                    style={{ background: c }}>
                    {d.color === c && <Check className={`h-4 w-4 ${c === "#2727E2" ? "text-white" : "text-heading"}`} strokeWidth={2.5} />}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <Label htmlFor="aon-logo">Logo link (optional)</Label>
              <input id="aon-logo" type="url" inputMode="url" value={d.logo ?? ""} onChange={(e) => set("logo", e.target.value.trim() || undefined)} placeholder="https://…/logo.png" className={FIELD} />
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-full border border-line p-2 pr-5">
            <CampaignDisc campaign={asCampaign({ id: "", name: d.name, description: d.description, color: d.color, logo: d.logo, sponsor: "", createdAt: 0 })} size={44} />
            <div className="min-w-0">
              <p className="truncate text-sm/none text-heading">{d.name || "Your name"}</p>
              <p className="mt-2 truncate text-xs/none text-nav-muted">{d.description || "What hunters read"}</p>
            </div>
          </div>
        </Section>

        <Section title="Where drops go">
          <div>
            <Label hint={`${d.areas.length}/${LIMITS.areasMax}`}>Cities</Label>
            <div className="flex flex-wrap gap-2">
              {CITIES.map((c) => (
                <button key={c.id} type="button" aria-pressed={cityOn(c.id)} onClick={() => toggleCity(c.id)}
                  disabled={!cityOn(c.id) && d.areas.length >= LIMITS.areasMax}
                  className={`h-10 cursor-pointer rounded-full px-4 text-sm/none motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${cityOn(c.id) ? "bg-brand text-white" : "bg-surface text-heading hover:bg-line"}`}>
                  {c.name}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-3xl bg-surface p-4">
            <p className="text-sm/none text-heading">A neighbourhood instead</p>
            <p className="mt-2 text-xs/[140%] text-nav-muted">Stand at your shop and tap below.</p>
            {!pin ? (
              <button type="button" onClick={locate} disabled={locating || d.areas.length >= LIMITS.areasMax} className={`${SECONDARY} mt-3`}>
                {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" strokeWidth={1.75} />} Use where I am
              </button>
            ) : (
              <div className="mt-3 flex flex-col gap-3">
                <input aria-label="Neighbourhood name" value={pinName} onChange={(e) => setPinName(e.target.value.slice(0, LIMITS.labelMax))} placeholder="Name it, e.g. Barnawa" className={`${FIELD} bg-white`} />
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How far around it">
                  {RADII.map((r) => (
                    <button key={r} type="button" role="radio" aria-checked={pinR === r} onClick={() => setPinR(r)}
                      className={`h-10 cursor-pointer rounded-full px-4 text-sm/none ${pinR === r ? "bg-brand text-white" : "bg-white text-heading"}`}>
                      {r >= 1000 ? `${r / 1000} km` : `${r} m`}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={addPin} disabled={pinName.trim().length < LIMITS.labelMin} className={PRIMARY}>Add area</button>
                  <button type="button" onClick={() => setPin(null)} className={SECONDARY}>Cancel</button>
                </div>
              </div>
            )}
          </div>
          {d.areas.length > 0 && <div className="flex flex-wrap gap-2">{areaChips}</div>}
          {d.areas.length >= LIMITS.areasMax && <p className="text-xs/[140%] text-nav-muted">Area limit reached. Remove one to add another.</p>}
        </Section>

        <Section title="When">
          <div>
            <Label>Days</Label>
            <div className="grid grid-cols-7 gap-1.5">
              {DAY_LABELS.map(({ v: n, s }) => (
                <button key={n} type="button" aria-pressed={d.days.includes(n)} onClick={() => toggleDay(n)}
                  className={`h-10 cursor-pointer rounded-full text-sm/none ${d.days.includes(n) ? "bg-brand text-white" : "bg-surface text-heading"}`}>
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(["startHour", "endHour"] as const).map((k) => (
              <div key={k} className="min-w-0">
                <Label htmlFor={`aon-${k}`}>{k === "startHour" ? "From" : "Until"} (Nigeria time)</Label>
                <select id={`aon-${k}`} value={d[k]} onChange={(e) => set(k, Number(e.target.value))} className={`${FIELD} cursor-pointer appearance-none`}>
                  {Array.from({ length: k === "startHour" ? 24 : 24 }, (_, i) => (k === "startHour" ? i : i + 1)).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Budget">
          <div className="grid grid-cols-2 gap-3">
            <GInput id="aon-min" label="Smallest drop" value={d.minDropG} onChange={(x) => set("minDropG", x)} />
            <GInput id="aon-max" label="Biggest drop" value={d.maxDropG} onChange={(x) => set("maxDropG", x)} />
            <GInput id="aon-day" label="Most per day" value={d.dailyCapG} onChange={(x) => set("dailyCapG", x)} />
            <GInput id="aon-total" label="Total budget" value={d.totalBudgetG} onChange={(x) => set("totalBudgetG", x)} />
          </div>
          <details className="group rounded-3xl bg-surface px-5 py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm/none text-heading">
              More options <ChevronRight className="h-4 w-4 text-nav-muted motion-safe:transition-transform group-open:rotate-90" />
            </summary>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <Label htmlFor="aon-live">Drops out at once</Label>
                <input id="aon-live" inputMode="numeric" value={d.maxLive} onChange={(e) => set("maxLive", e.target.value.replace(/\D/g, "").slice(0, 3))} className={`${FIELD} bg-white`} />
              </div>
              <div className="min-w-0">
                <Label htmlFor="aon-hours">Each drop lasts</Label>
                <select id="aon-hours" value={d.dropHours} onChange={(e) => set("dropHours", e.target.value)} className={`${FIELD} cursor-pointer appearance-none bg-white`}>
                  {[6, 12, 24, 48, 72].map((h) => <option key={h} value={h}>{h} hours</option>)}
                </select>
              </div>
            </div>
          </details>

          {!est && (
            <p className="rounded-3xl border border-dashed border-line p-4 text-sm/[140%] text-nav-muted">
              Fill in the budget to see your estimate.
            </p>
          )}
          {est && (
            <div className="rounded-3xl border border-line p-4">
              <p className="text-sm/[140%] text-heading">
                About <b className="font-normal text-brand">{est.dropsPerDay} drops a day</b>, {d.days.length === 7 ? "every day" : `${est.activeDaysPerWeek} days a week`}.
              </p>
              <p className="mt-2 text-sm/[140%] text-nav-muted">
                Lasts at least {est.daysOfBudget} day{est.daysOfBudget === 1 ? "" : "s"}. You only pay for drops that are found.
              </p>
            </div>
          )}
        </Section>

        {reviewOnSave && (
          <p className="rounded-3xl bg-streak-bg px-5 py-4 text-sm/[140%] text-heading">
            These changes need a quick review. New drops pause until then.
          </p>
        )}

        <div className="sticky bottom-0 -mx-6 bg-white px-6 pb-1 pt-3">
          {(err || (touched && !v.ok)) && <Notice tone="err" className="mb-3">{err || (!v.ok ? v.error : "")}</Notice>}
          <button type="submit" disabled={busy} className={`${PRIMARY} h-14 w-full text-base/none`}>
            {busy ? <><Loader2 className="h-5 w-5 animate-spin" /> Confirm in your wallet</> : editing ? "Save changes" : "Submit for review"}
          </button>
          <p className="mt-3 text-center text-xs/[140%] text-nav-muted">Signing only confirms it&apos;s you. No G$ moves.</p>
        </div>
      </form>
    </Sheet>
  );
}

// ── Cards and detail ──────────────────────────────────────────────────────────

function CampaignRow({ v, onOpen }: { v: AonView; onOpen: () => void }) {
  const s = statusLine(v);
  const c = v.campaign;
  // Nothing has gone out yet: zeros would read like failure, so show the plan instead.
  const started = c.status === "active" || v.money.spentG + v.money.liveG + v.money.heldG + v.money.refundedG > 0;
  const used = c.totalBudgetG ? Math.min(100, ((v.money.spentG + v.money.liveG) / c.totalBudgetG) * 100) : 0;
  return (
    <button type="button" onClick={onOpen} className={`${CARD} w-full cursor-pointer p-5 text-left motion-safe:transition-shadow hover:shadow-[0px_0px_20px_0px_#00000014]`}>
      <div className="flex items-center gap-3">
        <CampaignDisc campaign={asCampaign(c)} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base/none text-heading">{c.name}</p>
          <p className="mt-2 flex items-center gap-2 text-sm/none text-nav-muted"><StatusDot tone={s.tone} /><span className="truncate">{s.text}</span></p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-nav-muted" strokeWidth={1.75} />
      </div>
      {started ? (
        <>
          <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-surface"><span className="block h-full rounded-full bg-brand" style={{ width: `${used}%` }} /></div>
          <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs/none text-nav-muted tabular-nums">
            <span>{fmt(v.money.spentG)} found</span>
            <span>{v.liveDrops} on the map</span>
            <span>{fmt(v.money.leftG)} left</span>
          </div>
        </>
      ) : (
        <p className="mt-4 text-xs/none text-nav-muted tabular-nums">{fmt(c.totalBudgetG)} budget · {fmt(c.dailyCapG)} a day</p>
      )}
    </button>
  );
}

function NextStep({ v, onEdit }: { v: AonView; onEdit: () => void }) {
  const c = v.campaign;
  let box: { title: string; body: string; action?: React.ReactNode } | null = null;
  if (c.status === "pending") box = { title: "Waiting for review", body: "Usually within a day. Set your spending limit so drops start right after." };
  else if (c.status === "rejected") box = { title: "Needs a change", body: c.note ?? "Something needs fixing before it can start.", action: <button type="button" onClick={onEdit} className={PRIMARY}>Edit and resubmit</button> };
  else if (c.status === "paused" && c.pausedBy === "admin") box = { title: "Paused by GoodDrops", body: c.note ?? "Message us and we'll sort it out." };
  else if (c.status === "active" && v.plan?.code === "no-spots") box = { title: "Not enough known spots yet", body: "Add a city or a wider area.", action: <button type="button" onClick={onEdit} className={SECONDARY}>Change areas</button> };
  else if (c.status === "active" && v.plan?.code === "budget-used") box = { title: "Budget used up", body: "Raise the total budget to keep going.", action: <button type="button" onClick={onEdit} className={SECONDARY}>Raise budget</button> };
  else if (c.status === "ended" && (v.money.liveG > 0 || v.money.heldG > 0)) box = { title: "Ending", body: `Unfound G$ returns to your wallet within ${c.dropHours} hours.` };
  if (!box) return null;
  return (
    <div className={`${CARD} p-5 sm:p-6`}>
      <p className="text-base/none text-heading">{box.title}</p>
      <p className="mt-2 text-sm/[140%] text-nav-muted">{box.body}</p>
      {box.action && <div className="mt-4 flex">{box.action}</div>}
    </div>
  );
}

/** The impact report inside the portal, with the controls to share it. */
function ReportView({ v, address, onBack, onChanged }: {
  v: AonView; address: string; onBack: () => void; onChanged: (v: AonView) => void;
}) {
  const act = useAonAction(address);
  const c = v.campaign;
  const [report, setReport] = useState<AonReport | null>(null);
  const [err, setErr] = useState(false);
  const [tryN, setTryN] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const link = c.shareToken && typeof window !== "undefined" ? `${window.location.origin}/impact/${c.shareToken}` : "";

  useEffect(() => { track("aon_report_opened", { surface: "portal" }); }, []);
  useEffect(() => {
    let live = true;
    setErr(false);
    fetch(`/api/aon/report?id=${c.id}&owner=${address}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { if (live) setReport(j.report); })
      .catch(() => { if (live) setErr(true); });
    return () => { live = false; };
  }, [address, c.id, tryN]);

  async function toggleShare(on: boolean) {
    setBusy(true); setMsg(null);
    const r = await act(on ? "share" : "unshare", c.id, null);
    setBusy(false);
    if ("error" in r) { setMsg({ tone: "err", text: r.error }); return; }
    onChanged(r.view);
    setMsg({ tone: "ok", text: on ? "Link ready. Anyone with it can see this report." : "Sharing stopped. The old link no longer works." });
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      track("aon_report_link_copied");
      setMsg({ tone: "ok", text: "Link copied." });
    } catch {
      (document.getElementById("aon-share-link") as HTMLInputElement | null)?.select();
      setMsg({ tone: "info", text: "Copy the link above." });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <button type="button" onClick={onBack} className={SECONDARY}><ArrowLeft className="h-4 w-4" strokeWidth={1.75} /> Back to campaign</button>
      </div>

      <div className={`${CARD} p-5 sm:p-6`}>
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand"><Link2 className="h-5 w-5" strokeWidth={1.75} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-base/none text-heading">{link ? "Shared" : "Share this report"}</p>
            <p className="mt-2 text-sm/[140%] text-nav-muted">{link ? "Anyone with this link can see it. Stop any time." : "Get a link for your team or your customers. It shows counts only, never who found what."}</p>
          </div>
        </div>
        {link ? (
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input id="aon-share-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Share link" className={`${FIELD} min-w-0 flex-1 text-sm/none`} />
            <div className="flex gap-2">
              <button type="button" onClick={copy} className={`${PRIMARY} flex-1 sm:flex-none`}><Copy className="h-4 w-4" strokeWidth={1.75} /> Copy</button>
              <button type="button" onClick={() => toggleShare(false)} disabled={busy} className={`${SECONDARY} h-12 flex-1 sm:flex-none`}>
                {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Confirm in your wallet</> : "Stop sharing"}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => toggleShare(true)} disabled={busy} className={`${PRIMARY} mt-4 w-full sm:w-auto`}>
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Confirm in your wallet</> : "Create a link"}
          </button>
        )}
        {msg && <Notice tone={msg.tone} className="mt-4">{msg.text}</Notice>}
      </div>

      {err && !report ? (
        <Notice tone="err" action={<RetryLink onClick={() => setTryN((x) => x + 1)} />}>Couldn&apos;t load the report.</Notice>
      ) : !report ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading the report">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => <div key={i} className={`${CARD} p-5`}><Skeleton className="h-3 w-20" /><Skeleton className="mt-4 h-8 w-24" /></div>)}
          </div>
          <div className={`${CARD} p-6`}><Skeleton className="h-36 w-full rounded-2xl" /></div>
        </div>
      ) : (
        <ImpactReport r={report} nowS={Math.floor(Date.now() / 1000)} />
      )}
    </div>
  );
}

function Detail({ v, all, funds, fundsErr, loading, onRetry, seeder, address, onBack, onEdit, onChanged }: {
  v: AonView; all: AonView[]; funds: Funds | null; fundsErr: boolean; loading: boolean; onRetry: () => void; seeder: string; address: string;
  onBack: () => void; onEdit: () => void; onChanged: (v: AonView, said?: string) => void;
}) {
  const act = useAonAction(address);
  const c = v.campaign;
  const s = statusLine(v);
  const [busy, setBusy] = useState<AonAction | null>(null);
  const [msg, setMsg] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [log, setLog] = useState(v.log ?? null);
  const [logErr, setLogErr] = useState(false);
  const [logTry, setLogTry] = useState(0);
  const [showReport, setShowReport] = useState(false);

  useEffect(() => {
    let live = true;
    setLogErr(false);
    fetch(`/api/aon?owner=${address}&id=${c.id}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { if (live) setLog(j.campaigns?.[0]?.log ?? []); })
      .catch(() => { if (live) setLogErr(true); });
    return () => { live = false; };
  }, [address, c.id, c.updatedAt, logTry]);

  const SAID: Partial<Record<AonAction, string>> = {
    pause: "Paused. Drops already out stay until they expire.",
    resume: "Back on. New drops go out within 10 minutes.",
    withdraw: "Withdrawn. Unfound G$ returns to your wallet.",
  };
  async function run(a: AonAction) {
    setBusy(a); setMsg("");
    const r = await act(a, c.id, null);
    setBusy(null);
    if ("error" in r) { setMsg(r.error); return; }
    setConfirmEnd(false);
    onChanged(r.view, SAID[a]);
  }

  // Before anything has gone out, a breakdown of zeros and an empty feed is noise: show the plan instead.
  const started = c.status === "active" || v.money.spentG + v.money.liveG + v.money.heldG + v.money.refundedG > 0;
  const showFunding = c.status !== "ended" && c.status !== "rejected";
  const funding = <FundingCard views={all} funds={funds} fundsErr={fundsErr} loading={loading} seeder={seeder} onApproved={() => onChanged(v)} onRetry={onRetry} compact />;
  if (showReport) return <ReportView v={v} address={address} onBack={() => setShowReport(false)} onChanged={(nv) => onChanged(nv)} />;

  const todayPct = c.dailyCapG ? Math.min(100, (v.placedTodayG / c.dailyCapG) * 100) : 0;
  const areas = c.areas.map((a) => resolveArea(a)?.label).filter(Boolean).join(", ");
  const dayText = c.days.length === 7 ? "Every day" : DAY_LABELS.filter((x) => c.days.includes(x.v)).map((x) => x.s).join(", ");

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={onBack} aria-label="Back to always-on campaigns"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line bg-white text-heading hover:bg-surface">
            <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <CampaignDisc campaign={asCampaign(c)} size={44} />
          <div className="min-w-0">
            <h2 className="truncate text-2xl/none text-heading lg:text-3xl/none">{c.name}</h2>
            <p className="mt-2 flex items-center gap-2 text-sm/none text-nav-muted">
              <StatusDot tone={s.tone} /><span className="truncate">{s.text}{v.plan && c.status === "active" ? ` · checked ${ago(v.plan.at)}` : ""}</span>
            </p>
          </div>
        </div>
        {c.status !== "ended" && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onEdit} className={SECONDARY}>Edit</button>
            {c.status === "active" && (
              <button type="button" onClick={() => run("pause")} disabled={!!busy} className={SECONDARY}>
                {busy === "pause" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pause className="h-4 w-4" strokeWidth={1.75} />} Pause
              </button>
            )}
            {c.status === "paused" && c.pausedBy !== "admin" && (
              <button type="button" onClick={() => run("resume")} disabled={!!busy} className={SECONDARY}>
                {busy === "resume" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" strokeWidth={1.75} />} Resume
              </button>
            )}
            <button type="button" onClick={() => setConfirmEnd(true)} className={`${SECONDARY} text-danger`}>
              <Trash2 className="h-4 w-4" strokeWidth={1.75} /> Withdraw
            </button>
          </div>
        )}
      </div>
      {msg && !confirmEnd && <Notice tone="err" className="mb-4">{msg}</Notice>}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.16fr_1fr] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-6">
          <NextStep v={v} onEdit={onEdit} />
          {/* On a phone the spending limit is the one thing to act on, so it comes before the numbers. */}
          {showFunding && <div className="empty:hidden lg:hidden">{funding}</div>}
          <div className={`${CARD} p-5 sm:p-6`}>
            <div className="mb-5 flex items-baseline justify-between gap-3">
              <h3 className="text-xl/none text-heading">Your budget</h3>
              <span className="text-sm/none text-nav-muted tabular-nums">{fmt(c.totalBudgetG)}</span>
            </div>
            {started ? <MoneyBar v={v} /> : (
              <p className="text-sm/[140%] text-nav-muted tabular-nums">{fmt(c.dailyCapG)} a day at most. Nothing is spent until hunters find drops.</p>
            )}
          </div>
          {started && (
            <button type="button" onClick={() => setShowReport(true)}
              className={`${CARD} flex w-full cursor-pointer items-center gap-3 p-5 text-left motion-safe:transition-shadow hover:shadow-[0px_0px_20px_0px_#00000014] sm:p-6`}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand"><BarChart3 className="h-5 w-5" strokeWidth={1.75} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-base/none text-heading">Impact report</p>
                <p className="mt-2 text-sm/[140%] text-nav-muted">{c.shareToken ? "People reached, day by day. Shared by link." : "People reached, day by day. Share it with anyone."}</p>
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-nav-muted" strokeWidth={1.75} />
            </button>
          )}
          {c.status === "active" && (
            <div className={`${CARD} p-5 sm:p-6`}>
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-xl/none text-heading">Today</h3>
                <span className="text-sm/none text-nav-muted tabular-nums">{fmt(v.placedTodayG)} of {fmt(c.dailyCapG)}</span>
              </div>
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-surface"><span className="block h-full rounded-full bg-brand" style={{ width: `${todayPct}%` }} /></div>
              <p className="mt-3 text-sm/[140%] text-nav-muted">{v.liveDrops} on the map now · {hourLabel(c.startHour)} to {hourLabel(c.endHour)}</p>
            </div>
          )}
          {started && <div className={`${CARD} p-5 sm:p-6`}>
            <h3 className="mb-4 text-xl/none text-heading">Activity</h3>
            {logErr && log === null ? (
              <Notice tone="err" action={<RetryLink onClick={() => setLogTry((n) => n + 1)} />}>Couldn&apos;t load activity.</Notice>
            ) : log === null ? (
              <div className="flex flex-col gap-2">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-14 rounded-2xl" />)}</div>
            ) : log.length === 0 ? (
              <p className="text-sm/[140%] text-nav-muted">
                Nothing yet. First drops go out during your hours.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {log.filter((l) => l.kind !== "note").slice(0, 20).map((l, i) => (
                  <li key={i} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-heading">
                      {l.kind === "claimed" ? <Check className="h-4 w-4" strokeWidth={2} /> : l.kind === "refund" ? <Wallet className="h-4 w-4" strokeWidth={1.75} /> : l.kind === "reclaim" ? <Clock className="h-4 w-4" strokeWidth={1.75} /> : <MapPin className="h-4 w-4" strokeWidth={1.75} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm/[140%] text-heading">{LOG_TEXT[l.kind]}{l.count ? ` · ${l.count}` : ""}</p>
                      <p className="mt-1 text-xs/none text-nav-muted">{ago(l.at)}</p>
                    </div>
                    {l.g > 0 && <span className="shrink-0 text-sm/none text-heading tabular-nums">{fmt(l.g)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {showFunding && <div className="hidden lg:block lg:empty:hidden">{funding}</div>}
          <div className={`${CARD} p-5 sm:p-6`}>
            <h3 className="mb-4 text-xl/none text-heading">Settings</h3>
            <dl className="flex flex-col gap-3 text-sm/[140%]">
              {[
                ["Areas", areas],
                ["Days", dayText],
                ["Hours", `${hourLabel(c.startHour)} to ${hourLabel(c.endHour)} (Nigeria time)`],
                ["Drop size", c.minDropG === c.maxDropG ? fmt(c.minDropG) : `${fmt(c.minDropG)} to ${fmt(c.maxDropG)}`],
                ["Most per day", fmt(c.dailyCapG)],
                ["Out at once", `${c.maxLive} drops, each for ${c.dropHours} hours`],
              ].map(([k, val]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="shrink-0 text-nav-muted">{k}</dt>
                  <dd className="min-w-0 text-right text-heading">{val}</dd>
                </div>
              ))}
            </dl>
            {c.description && <p className="mt-4 border-t border-line pt-4 text-sm/[140%] text-nav-muted">{c.description}</p>}
          </div>
        </div>
      </div>

      {confirmEnd && (
        <Sheet title="Withdraw this campaign?" onClose={() => setConfirmEnd(false)} width={460} dismissible={!busy}>
          <div className="flex flex-col gap-4 pb-2">
            <p className="text-sm/[140%] text-nav-muted">
              No new drops go out. Drops already out stay up to {c.dropHours} hours, then everything unfound comes back to you.
            </p>
            <div className="flex items-baseline justify-between gap-3 rounded-3xl bg-surface p-4 text-sm/none">
              <span className="text-nav-muted">Coming back</span>
              <span className="text-heading tabular-nums">up to {fmt(v.money.heldG + v.money.liveG)}</span>
            </div>
            <p className="text-xs/[140%] text-nav-muted">This can&apos;t be undone.</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirmEnd(false)} className={SECONDARY}>Keep it running</button>
              <button type="button" onClick={() => run("withdraw")} disabled={!!busy} className={`${PRIMARY} bg-danger hover:bg-danger/90`}>
                {busy === "withdraw" ? <><Loader2 className="h-4 w-4 animate-spin" /> Confirm in your wallet</> : "Withdraw"}
              </button>
            </div>
            {msg && <Notice tone="err">{msg}</Notice>}
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ── Panel ─────────────────────────────────────────────────────────────────────

const STEPS = [
  { title: "Pick where and how much", desc: "Areas, hours and a daily limit." },
  { title: "Set a spending limit", desc: "Your G$ stays in your wallet." },
  { title: "Drops go out daily", desc: "Unfound drops come back and go out again." },
];

export function AlwaysOnPanel({ address }: { address: string }) {
  const { views, setViews, seeder, bounds, funds, fundsErr, err, loading, load } = useAlwaysOn(address);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ editing: AonCampaign | null } | null>(null);
  const [notice, setNotice] = useState<Msg | null>(null);

  const open = views?.find((x) => x.campaign.id === openId) ?? null;
  const upsert = (nv: AonView) => setViews((xs) => {
    const list = xs ?? [];
    return list.some((x) => x.campaign.id === nv.campaign.id) ? list.map((x) => (x.campaign.id === nv.campaign.id ? nv : x)) : [nv, ...list];
  });

  if (views === null && !err) {
    // Placeholders shaped like the real rows. White cards, because grey blocks vanish on the grey page.
    return (
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_1.16fr] lg:gap-12" aria-busy="true" aria-label="Loading your campaigns">
        <div className="flex flex-col gap-3">
          {Array.from({ length: 2 }, (_, i) => (
            <div key={i} className={`${CARD} p-5`}>
              <div className="flex items-center gap-3">
                <Skeleton className="h-11 w-11 shrink-0" />
                <div className="flex flex-col gap-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-24" /></div>
              </div>
              <Skeleton className="mt-5 h-1.5 w-full" />
            </div>
          ))}
        </div>
        <div className={`${CARD} hidden p-6 lg:block`}><Skeleton className="h-4 w-40" /><Skeleton className="mt-4 h-3 w-64" /><Skeleton className="mt-6 h-12 w-48" /></div>
      </div>
    );
  }
  if (err && !views) {
    return (
      <div className={`${CARD} flex flex-col items-center gap-y-4 p-8 text-center`} role="alert">
        <p className="text-xl/none text-heading">Couldn&apos;t load your campaigns</p>
        <p className="max-w-[300px] text-sm/[140%] text-nav-muted">They&apos;re still running. Check your connection.</p>
        <button type="button" onClick={() => load()} disabled={loading} className={`${PRIMARY} mt-2`}>
          {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Trying again</> : "Try again"}
        </button>
      </div>
    );
  }
  const list = views ?? [];

  const formSheet = form && (
    <CampaignForm
      address={address} editing={form.editing} bounds={bounds}
      onClose={() => setForm(null)}
      onDone={(nv, review) => {
        upsert(nv); setForm(null); setOpenId(nv.campaign.id);
        setNotice({ tone: "ok", text: form.editing ? (review ? "Saved. Back for a quick review." : "Saved.") : "Submitted for review. Usually within a day." });
        void load();
      }}
    />
  );

  // A refresh that fails while campaigns are on screen: keep showing them, say so quietly.
  const stale = err && views && (
    <Notice tone="warn" className="mb-4" action={<RetryLink onClick={() => load()} busy={loading} />}>
      Couldn&apos;t refresh. Your campaigns keep running.
    </Notice>
  );

  if (open) {
    return (
      <>
        {stale}
        {notice && <Notice tone={notice.tone} className="mb-4">{notice.text}</Notice>}
        <Detail
          v={open} all={list} funds={funds} fundsErr={fundsErr} loading={loading} onRetry={() => void load()} seeder={seeder ?? ""} address={address}
          onBack={() => { setOpenId(null); setNotice(null); }}
          onEdit={() => setForm({ editing: open.campaign })}
          onChanged={(nv, said) => { upsert(nv); setNotice(said ? { tone: "ok", text: said } : null); void load(); }}
        />
        {formSheet}
      </>
    );
  }

  return (
    <>
    {stale}
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_1.16fr] lg:gap-12">
      <div className="flex min-w-0 flex-col gap-3">
        {!seeder ? (
          <div className={`${CARD} p-6`}>
            <p className="text-xl/none text-heading">Opening soon</p>
            <p className="mt-3 text-sm/[140%] text-nav-muted">Use the One-off tab for now.</p>
          </div>
        ) : list.length === 0 ? (
          <div className={`${CARD} flex flex-col items-start gap-y-4 p-6`}>
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-soft text-brand"><Clock className="h-6 w-6" strokeWidth={1.75} /></span>
            <p className="text-xl/none text-heading">Drops that run themselves</p>
            <p className="text-sm/[140%] text-nav-muted">Set a budget once. New drops go out around your area every day.</p>
            <button type="button" onClick={() => setForm({ editing: null })} className={`${PRIMARY} mt-1`}><Plus className="h-4 w-4" strokeWidth={2} /> Start a campaign</button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 px-1">
              <p className="text-sm/none text-nav-muted">{list.length} always-on campaign{list.length === 1 ? "" : "s"}</p>
              <button type="button" onClick={() => setForm({ editing: null })} className={SECONDARY}><Plus className="h-4 w-4" strokeWidth={2} /> New</button>
            </div>
            {list.map((v) => <CampaignRow key={v.campaign.id} v={v} onOpen={() => { setOpenId(v.campaign.id); setNotice(null); }} />)}
          </>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        {seeder && list.length > 0 && (
          <FundingCard views={list} funds={funds} fundsErr={fundsErr} loading={loading} seeder={seeder} onApproved={() => void load()} onRetry={() => void load()} />
        )}
        {list.length === 0 && <div className={`${CARD} p-6`}>
          <h3 className="mb-5 text-xl/none text-heading">How it works</h3>
          <ol className="flex flex-col gap-2">
            {STEPS.map((st, i) => (
              <li key={st.title} className="flex items-start gap-3 rounded-2xl p-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-sm/none text-heading">{i + 1}</span>
                <div className="min-w-0">
                  <p className="text-base/none text-heading">{st.title}</p>
                  <p className="mt-2 text-sm/[140%] text-nav-muted">{st.desc}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 flex items-start gap-2 rounded-2xl bg-surface p-4 text-sm/[140%] text-heading">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" strokeWidth={1.75} />
            You only pay for drops that are found. Stop any time.
          </p>
        </div>}
      </div>
      {formSheet}
    </div>
    </>
  );
}
