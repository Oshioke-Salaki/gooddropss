"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Lightbulb, Flag, Tag, Store, Medal, Repeat, ChartColumn, Banknote, Gift, HeartPulse, Map, LogOut, Equal, X, CalendarDays, Fuel, Copy, Check, Wallet, UserX, UserSearch, ClipboardList, Smartphone, PartyPopper, Handshake,
  ChevronDown, PanelLeftClose, PanelLeftOpen,
  type LucideIcon,
} from "lucide-react";
import clsx from "clsx";
import { useAccount } from "wagmi";
import { canSeeMoney } from "@/lib/admins";
import type { RewardFunds, RewardGas } from "@/lib/rewardGas";
import type { Landmark, Spot } from "@/types";
import { spotStatus } from "@/lib/spotStatus";
import { Logo } from "@/components/Logo";
import { BrandMark } from "@/components/BrandMark";
import { CountBadge } from "@/components/admin/ui";

// The admin console's chrome: a white sidebar at lg and up (pages grouped by job,
// each group folds, and the whole bar slims to an icon rail with "["), and a top
// bar below lg whose menu opens as the same groups. It
// wraps every /admin/* page after the password gate, so the whole console shares
// one navigation surface and one background.
type BadgeKey = "suggestions" | "reports" | "businesses" | "events" | "aon" | "connections";
interface NavItem { href: string; label: string; Icon: LucideIcon; badge?: BadgeKey; allow?: (address?: string | null) => boolean }
interface NavGroup { id: string; label: string; items: NavItem[] }

// Grouped by the job at hand, so 15 pages read as five short lists. Analytics
// stays on top on its own: it's where every visit starts.
const HOME: NavItem = { href: "/admin/analytics", label: "Analytics", Icon: ChartColumn };
const GROUPS: NavGroup[] = [
  { id: "money", label: "Money", items: [
    { href: "/admin/cashouts", label: "Money in & out", Icon: Banknote, allow: canSeeMoney },
    { href: "/admin/player-money", label: "Player check", Icon: UserSearch, allow: canSeeMoney },
  ] },
  { id: "map", label: "Map", items: [
    { href: "/admin/suggestions", label: "Suggestions", Icon: Lightbulb, badge: "suggestions" },
    { href: "/admin/reports",     label: "Reports",     Icon: Flag,      badge: "reports" },
    { href: "/admin/places",      label: "Places",      Icon: Tag },
    { href: "/admin/coverage",    label: "Coverage",    Icon: Map },
  ] },
  { id: "business", label: "Businesses", items: [
    { href: "/admin/businesses", label: "GoodSpots", Icon: Store,        badge: "businesses" },
    { href: "/admin/always-on",  label: "Always on", Icon: Repeat,       badge: "aon" },
    { href: "/admin/events",     label: "Events",    Icon: CalendarDays, badge: "events" },
  ] },
  { id: "players", label: "Players", items: [
    { href: "/admin/competition", label: "Competition",  Icon: Gift },
    { href: "/admin/season",      label: "Season forms", Icon: ClipboardList },
    { href: "/admin/badges",      label: "Badges",       Icon: Medal },
    { href: "/admin/partners",    label: "Partners",     Icon: Handshake },
    { href: "/admin/valora",      label: "Valora",       Icon: Smartphone },
    { href: "/admin/wrapped",     label: "Wrapped",      Icon: PartyPopper },
    { href: "/admin/paused",      label: "Paused",       Icon: UserX, badge: "connections" },
  ] },
  { id: "system", label: "System", items: [
    { href: "/admin/health", label: "Health", Icon: HeartPulse },
  ] },
];

// Remembered on this device: which groups are folded, and the slim icon rail.
const FOLD_KEY = "gd:admin:folded";
const RAIL_KEY = "gd:admin:rail";
const readJson = <T,>(k: string, fallback: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; } };
const writeJson = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

const LINK = "flex items-center gap-2.5 rounded-full px-4 py-3 text-sm/none whitespace-nowrap motion-safe:transition-colors cursor-pointer";
const LINK_IDLE = "text-nav-muted hover:bg-surface hover:text-heading";
const LINK_ACTIVE = "bg-nav-active-bg text-nav-active";

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { address } = useAccount();
  const [pending, setPending] = useState(0);
  const [gas, setGas] = useState<(RewardGas & RewardFunds & { wallet: string }) | null>(null);
  const [gasWalletLow, setGasWalletLow] = useState<{ wallet: string; celo: number; level: "low" | "empty" } | null>(null);
  const [reports, setReports] = useState(0);
  const [pendingBiz, setPendingBiz] = useState(0);
  const [eventReview, setEventReview] = useState(0);
  const [aonReview, setAonReview] = useState(0);
  const [connections, setConnections] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Live badge counts. Suggestions = pending landmarks; Reports = flagged drops.
  // Refresh on the shared update events + a slow interval so they stay honest
  // without hammering the API.
  useEffect(() => {
    let alive = true;
    const loadSuggestions = () =>
      fetch("/api/landmarks?scope=all")
        .then((r) => r.json())
        .then((d) => {
          if (!alive) return;
          const list = Array.isArray(d.landmarks) ? (d.landmarks as Landmark[]) : [];
          setPending(list.filter((l) => l.status === "pending").length);
        })
        .catch(() => {});
    const loadReports = () =>
      fetch("/api/moderation")
        .then((r) => (r.ok ? r.json() : { reported: [] }))
        .then((d) => { if (alive && Array.isArray(d.reported)) setReports(d.reported.length); })
        .catch(() => {});
    const loadBusinesses = () =>
      fetch("/api/spots?scope=all")
        .then((r) => (r.ok ? r.json() : { spots: [] }))
        .then((d) => {
          if (!alive) return;
          const list = Array.isArray(d.spots) ? (d.spots as Spot[]) : [];
          setPendingBiz(list.filter((s) => spotStatus(s) === "pending").length);
        })
        .catch(() => {});
    const loadEvents = () =>
      fetch("/api/admin/events", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { review: [] }))
        .then((d) => { if (alive && Array.isArray(d.review)) setEventReview(d.review.length); })
        .catch(() => {});
    const loadAon = () =>
      fetch("/api/admin/aon", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { campaigns: [] }))
        .then((d) => {
          if (!alive || !Array.isArray(d.campaigns)) return;
          // Waiting for review, plus anything the engine stopped on.
          setAonReview(d.campaigns.filter((v: { campaign: { status: string } }) => v.campaign.status === "pending").length + (d.health && d.health.ready === false ? 1 : 0));
        })
        .catch(() => {});
    // Reward wallet: payouts, bonuses and chests stall when it runs out of gas or of G$.
    const loadGas = () =>
      fetch("/api/admin/reward-gas", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (alive && d && typeof d.payoutsLeft === "number") setGas(d); })
        .catch(() => {});
    // Our own gas server's wallet: when it runs out, Alchemy has to pay instead.
    const loadGasWallet = () =>
      fetch("/api/admin/gas?low=1", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (alive && d && "low" in d) setGasWalletLow(d.low); })
        .catch(() => {});
    // Accounts claiming far apart on one internet connection.
    const loadConnections = () =>
      fetch("/api/admin/connections?count=1", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (alive && typeof d?.count === "number") setConnections(d.count); })
        .catch(() => {});
    const loadAll = () => { loadSuggestions(); loadReports(); loadBusinesses(); loadEvents(); loadAon(); loadGas(); loadGasWallet(); loadConnections(); };
    loadAll();
    window.addEventListener("gd:landmarks-updated", loadSuggestions);
    window.addEventListener("gd:moderation-updated", loadReports);
    window.addEventListener("gd:businesses-updated", loadBusinesses);
    window.addEventListener("gd:events-updated", loadEvents);
    window.addEventListener("gd:aon-updated", loadAon);
    window.addEventListener("gd:connections-updated", loadConnections);
    const t = setInterval(loadAll, 120_000);
    return () => {
      alive = false;
      window.removeEventListener("gd:landmarks-updated", loadSuggestions);
      window.removeEventListener("gd:moderation-updated", loadReports);
      window.removeEventListener("gd:businesses-updated", loadBusinesses);
      window.removeEventListener("gd:events-updated", loadEvents);
      window.removeEventListener("gd:aon-updated", loadAon);
      window.removeEventListener("gd:connections-updated", loadConnections);
      clearInterval(t);
    };
  }, []);

  // Navigating closes the phone menu; Escape does too.
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try { await fetch("/api/admin/logout", { method: "POST" }); } catch { /* reload re-checks the cookie anyway */ }
    window.location.reload();
  }

  const countFor = (badge?: BadgeKey) =>
    badge === "suggestions" ? pending : badge === "reports" ? reports : badge === "businesses" ? pendingBiz
      : badge === "events" ? eventReview : badge === "aon" ? aonReview : badge === "connections" ? connections : 0;
  const totalWaiting = pending + reports + pendingBiz + eventReview + aonReview + connections;

  // ── Folding and the icon rail ───────────────────────────────────────────────
  // Read after mount (the server can't see localStorage), so the first paint
  // matches the server and nothing flickers into place.
  const [folded, setFolded] = useState<string[]>([]);
  const [rail, setRail] = useState(false);
  useEffect(() => { setFolded(readJson<string[]>(FOLD_KEY, [])); setRail(readJson<boolean>(RAIL_KEY, false)); }, []);
  const toggleGroup = (id: string) => setFolded((cur) => {
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    writeJson(FOLD_KEY, next);
    return next;
  });
  const toggleRail = () => setRail((v) => { writeJson(RAIL_KEY, !v); return !v; });
  // "[" folds the sidebar to icons and back, like most consoles. Never while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      toggleRail();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const visible = (items: NavItem[]) => items.filter((n) => !n.allow || n.allow(address));
  const isActive = (href: string) => pathname.startsWith(href);
  const groups = GROUPS.map((g) => ({ ...g, items: visible(g.items) })).filter((g) => g.items.length > 0);

  const link = ({ href, label, Icon, badge }: NavItem, compact: boolean) => {
    const active = isActive(href);
    const n = countFor(badge);
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        title={compact ? (n ? `${label} (${n})` : label) : undefined}
        aria-label={compact ? label : undefined}
        className={clsx(
          "relative flex items-center rounded-full text-sm/none whitespace-nowrap motion-safe:transition-colors cursor-pointer",
          compact ? "w-10 h-10 justify-center mx-auto" : "gap-2.5 px-4 py-2.5",
          active ? LINK_ACTIVE : LINK_IDLE,
        )}
      >
        <Icon size={18} strokeWidth={1.75} className="shrink-0" />
        {compact ? (
          n > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-danger ring-2 ring-white" />
        ) : (
          <>
            <span className="truncate">{label}</span>
            <span className="ml-auto"><CountBadge n={n} /></span>
          </>
        )}
      </Link>
    );
  };

  /** One group: a header that folds it, and its links. A folded group still shows what's waiting. */
  const group = (g: NavGroup & { items: NavItem[] }) => {
    const hasActive = g.items.some((i) => isActive(i.href));
    // The page you're on is never hidden: its group stays open.
    const open = hasActive || !folded.includes(g.id);
    const waiting = g.items.reduce((sum, i) => sum + countFor(i.badge), 0);
    const listId = `admin-group-${g.id}`;
    return (
      <div key={g.id} className="flex flex-col">
        <button
          type="button"
          onClick={() => { if (!hasActive) toggleGroup(g.id); }}
          aria-expanded={open}
          aria-controls={listId}
          className={clsx("group flex items-center gap-2 px-4 pt-4 pb-2 text-[11px]/none tracking-[0.06em] uppercase text-nav-muted",
            hasActive ? "cursor-default" : "cursor-pointer hover:text-heading")}
        >
          <span>{g.label}</span>
          {!open && waiting > 0 && <span className="ml-1 normal-case tracking-normal"><CountBadge n={waiting} /></span>}
          {!hasActive && (
            <ChevronDown size={14} strokeWidth={2} className={clsx("ml-auto opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-[transform,opacity] duration-200", !open && "-rotate-90 opacity-100")} />
          )}
        </button>
        {/* Height animates between 0 and auto (grid rows), so folding never jumps. */}
        <div id={listId} className={clsx("grid motion-safe:transition-[grid-template-rows,opacity] duration-200 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
          <div className="overflow-hidden flex flex-col gap-0.5" inert={!open}>
            {g.items.map((i) => link(i, false))}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-surface font-sans lg:flex">
      {/* ── Sidebar (lg+): grouped, foldable, and slims to an icon rail ───── */}
      <aside
        className={clsx(
          "hidden lg:flex lg:flex-col shrink-0 sticky top-0 h-dvh bg-white border-r border-line py-6 motion-safe:transition-[width] duration-200 ease-out",
          rail ? "w-[76px] px-3" : "w-[248px] px-4",
        )}
      >
        <div className={clsx("flex items-center", rail ? "justify-center" : "justify-between px-2")}>
          {rail ? <BrandMark className="w-8 h-8" aria-label="GoodDrops" /> : <Logo size="md" />}
          {!rail && <span className="rounded-full bg-brand-soft text-brand text-xs/none px-2.5 py-1.5">Admin</span>}
        </div>

        <nav className="flex flex-col mt-6 min-h-0 overflow-y-auto no-scrollbar -mx-1 px-1" aria-label="Admin sections">
          {rail ? (
            <div className="flex flex-col gap-1">
              {link(HOME, true)}
              {groups.map((g) => (
                <div key={g.id} className="flex flex-col gap-1 pt-2 mt-2 border-t border-line" role="group" aria-label={g.label}>
                  {g.items.map((i) => link(i, true))}
                </div>
              ))}
            </div>
          ) : (
            <>
              {link(HOME, false)}
              {groups.map(group)}
            </>
          )}
        </nav>

        <div className={clsx("mt-auto pt-4 border-t border-line flex flex-col gap-1", rail && "items-center")}>
          <Link href="/" title={rail ? "Back to map" : undefined} aria-label={rail ? "Back to map" : undefined}
            className={clsx(rail ? "w-10 h-10 rounded-full flex items-center justify-center" : LINK, LINK_IDLE)}>
            <Map size={18} strokeWidth={1.75} /> {!rail && "Back to map"}
          </Link>
          <button type="button" onClick={signOut} disabled={signingOut} title={rail ? "Sign out" : undefined} aria-label={rail ? "Sign out" : undefined}
            className={clsx(rail ? "w-10 h-10 rounded-full flex items-center justify-center cursor-pointer" : LINK, LINK_IDLE, "disabled:opacity-50")}>
            <LogOut size={18} strokeWidth={1.75} /> {!rail && (signingOut ? "Signing out…" : "Sign out")}
          </button>
          <button type="button" onClick={toggleRail} aria-pressed={rail}
            title={rail ? "Expand sidebar  [" : "Collapse sidebar  ["}
            aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
            className={clsx(rail ? "w-10 h-10 rounded-full flex items-center justify-center cursor-pointer" : LINK, LINK_IDLE)}>
            {rail ? <PanelLeftOpen size={18} strokeWidth={1.75} /> : <PanelLeftClose size={18} strokeWidth={1.75} />}
            {!rail && <><span>Collapse</span><kbd className="ml-auto text-[11px]/none text-nav-muted border border-line rounded-md px-1.5 py-1 font-sans">[</kbd></>}
          </button>
        </div>
      </aside>

      {/* ── Top bar (below lg): the menu opens as the same groups, stacked ─── */}
      <header className="lg:hidden sticky top-0 z-40 bg-white border-b border-line">
        <div className="flex items-center justify-between gap-3 px-4 h-nav">
          <div className="flex items-center gap-3 min-w-0">
            <Logo size="md" />
            <span className="rounded-full bg-brand-soft text-brand text-xs/none px-2.5 py-1.5">Admin</span>
          </div>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="admin-mobile-links"
            className="relative w-10 h-10 rounded-full bg-nav-controls text-heading flex items-center justify-center cursor-pointer"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Equal className="w-5 h-5" />}
            {!menuOpen && totalWaiting > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-danger ring-2 ring-nav-controls" />}
          </button>
        </div>
        {menuOpen && (
          <div id="admin-mobile-links" className="border-t border-line shadow-[0px_4px_12px_0px_#0000000A] bg-white max-h-[calc(100dvh-var(--spacing-nav))] overflow-y-auto">
            <nav className="px-3 py-3 flex flex-col" aria-label="Admin sections">
              {link(HOME, false)}
              {groups.map(group)}
              <div className="mt-3 pt-3 border-t border-line grid grid-cols-2 gap-1">
                <Link href="/" className={clsx(LINK, LINK_IDLE)}>
                  <Map size={18} strokeWidth={1.75} /> Map
                </Link>
                <button type="button" onClick={signOut} disabled={signingOut} className={clsx(LINK, LINK_IDLE, "disabled:opacity-50")}>
                  <LogOut size={18} strokeWidth={1.75} /> Sign out
                </button>
              </div>
            </nav>
          </div>
        )}
      </header>

      {/* Page content */}
      <main className="min-w-0 flex-1">
        {gas && (gas.level !== "ok" || gas.gLevel !== "ok") && <GasBanner gas={gas} />}
        {gasWalletLow && (
          <Link href="/admin/health" role="alert" className={clsx("mx-4 lg:mx-10 mt-4 rounded-2xl px-4 py-3.5 flex items-center gap-3 text-sm/[140%]", gasWalletLow.level === "empty" ? "bg-danger/10 text-danger" : "bg-[#FFF4E5] text-[#8A4B00]")}>
            <Fuel className="w-5 h-5 shrink-0" strokeWidth={1.9} />
            <span>
              <span className="text-heading">{gasWalletLow.level === "empty" ? "The gas server's wallet is empty." : "The gas server's wallet is running low."}</span>{" "}
              {gasWalletLow.celo} CELO left. {gasWalletLow.level === "empty" && "Alchemy is paying for now. "}Open Health to top it up.
            </span>
          </Link>
        )}
        {children}
      </main>
    </div>
  );
}

/** Shown on every admin page while the reward wallet is low on CELO for gas, or on G$. */
function GasBanner({ gas }: { gas: RewardGas & RewardFunds & { wallet: string } }) {
  const [copied, setCopied] = useState(false);
  const critical = gas.level === "critical" || gas.gLevel === "critical";
  const gasLow = gas.level !== "ok", gLow = gas.gLevel !== "ok";
  const Icon = gasLow ? Fuel : Wallet;
  async function copy() {
    try { await navigator.clipboard.writeText(gas.wallet); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  }
  return (
    <div
      role="alert"
      className={clsx(
        "mx-4 lg:mx-10 mt-4 rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3 text-sm/[140%]",
        critical ? "bg-danger/10 text-danger" : "bg-[#FFF4E5] text-[#8A4B00]",
      )}
    >
      <Icon className="w-5 h-5 shrink-0" strokeWidth={1.9} />
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        {gLow && (
          <p>
            <span className="text-heading">{gas.gLevel === "critical" ? "Reward wallet is almost out of G$." : "Reward wallet is low on G$."}</span>{" "}
            {gas.g.toLocaleString("en-US")} G$ left. Send about {gas.topUpG.toLocaleString("en-US")} G$.
          </p>
        )}
        {gasLow && (
          <p>
            <span className="text-heading">{gas.level === "critical" ? "Reward wallet is out of gas." : "Reward wallet is low on gas."}</span>{" "}
            {gas.celo} CELO left: about {gas.payoutsLeft} payout{gas.payoutsLeft === 1 ? "" : "s"} at today&apos;s gas price. Send about {Number(gas.topUpCelo).toFixed(1)} CELO.
          </p>
        )}
        {critical && <p>Referral payouts, bonuses and welcome chests wait until it&apos;s refilled. Nothing is lost; they go out once it is.</p>}
      </div>
      <button
        type="button"
        onClick={copy}
        className="shrink-0 h-9 px-4 rounded-full bg-white text-heading text-sm/none flex items-center gap-2 cursor-pointer hover:bg-surface"
      >
        {copied ? <Check className="w-4 h-4" strokeWidth={2} /> : <Copy className="w-4 h-4" strokeWidth={2} />}
        {copied ? "Copied" : `Copy ${gas.wallet.slice(0, 6)}…${gas.wallet.slice(-4)}`}
      </button>
    </div>
  );
}
