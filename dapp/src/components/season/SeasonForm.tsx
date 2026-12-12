"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import clsx from "clsx";
import { Check, Clock, Loader2, RotateCw, ShieldCheck } from "lucide-react";
import { Nav } from "@/components/Nav";
import { useAuth } from "@/hooks/useAuth";
import { useWalletSession } from "@/hooks/useWalletSession";
import { useVerification } from "@/hooks/useVerification";
import { VerificationModal } from "@/components/VerificationModal";
import type { FormWindow } from "@/lib/seasonForms";

// Shared pieces for the season's player forms (/feedback, /content): the page
// frame, the "who are you" gate, and the inputs, so both forms look and behave
// the same.

export const CARD = "bg-white rounded-3xl shadow-[0px_0px_12px_0px_#0000000A] p-6";

export interface SeasonStatus {
  address: string | null;
  verified?: boolean;
  username?: string | null;
  window: FormWindow;
}

/**
 * Who this browser is, as the form's API sees it. Refetches when the wallet
 * session changes (sign in, sign out, confirm). `undefined` while loading.
 */
export function useSeasonStatus<T extends SeasonStatus>(endpoint: string) {
  const { address } = useAccount();
  const [data, setData] = useState<T | null | undefined>(undefined);
  const seq = useRef(0);

  // A failed reload keeps what was already on screen (a just-sent form must not
  // turn into "couldn't load"); only a first load that fails shows the error.
  const load = useCallback(async (): Promise<T | null> => {
    const mine = ++seq.current;
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as T;
      if (mine === seq.current) setData(d);
      return d;
    } catch {
      if (mine === seq.current) setData((prev) => prev ?? null);
      return null;
    }
  }, [endpoint]);

  useEffect(() => {
    load();
    const on = () => load();
    window.addEventListener("gd:session-changed", on);
    return () => window.removeEventListener("gd:session-changed", on);
  }, [load, address]);

  return { data, setData, reload: load };
}

/** Page frame: nav, title, intro, then the form beside its prizes and rules. */
export function SeasonPage({ title, tag, intro, aside, children }: {
  title: string; tag?: string; intro: string; aside: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-surface font-sans">
      <Nav />
      <div className="pt-nav">
        <div className="px-4 lg:px-15 pt-10 pb-32 max-w-310 mx-auto">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[32px]/none lg:text-4xl/none text-heading">{title}</h1>
            {tag && <span className="h-9 px-4 rounded-full bg-white text-sm/none text-heading flex items-center">{tag}</span>}
          </div>
          <p className="mt-4 max-w-[62ch] text-base/[150%] text-nav-muted">{intro}</p>
          <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
            <div className="min-w-0 flex flex-col gap-6">{children}</div>
            <aside className="min-w-0 flex flex-col gap-6 lg:sticky lg:top-28">{aside}</aside>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Everything between "opened the page" and "can fill in the form": sign in,
 * confirm it's you (one tap, lasts 30 days), and the open/closed window.
 * Renders children only once all of that is settled.
 */
export function SeasonGate({ status, opens, closed, needVerified, onRetry, children }: {
  status: SeasonStatus | null | undefined;
  opens: string;
  closed: string;
  /** Load the status again, for the "couldn't load" state. */
  onRetry: () => Promise<unknown>;
  /** Only verified players can send this form; show a Verify step otherwise. */
  needVerified?: boolean;
  children: React.ReactNode;
}) {
  const { ready, address, login } = useAuth();
  const session = useWalletSession(address);

  if (!ready || status === undefined) return <GateSkeleton />;
  if (status === null) return <LoadFailed onRetry={onRetry} />;
  if (status.window === "soon") return <Notice icon={<Clock className="w-5 h-5" strokeWidth={2} />} title="Opening soon" body={opens} />;
  if (status.window === "closed") return <Notice icon={<Clock className="w-5 h-5" strokeWidth={2} />} title="This has closed" body={closed} />;

  if (!address) {
    return (
      <Step title="Sign in to take part" body="Use the same account you play GoodDrops with, so any prize goes to you.">
        <PrimaryButton onClick={login}>Sign in</PrimaryButton>
      </Step>
    );
  }

  if (!status.address || status.address !== address.toLowerCase()) {
    return (
      <Step title="Confirm it's you" body="One quick tap so we know this is really you. It's free, and it lasts 30 days on this phone.">
        <PrimaryButton onClick={() => session.verify()} busy={session.verifying} busyLabel="Waiting for you to confirm">
          <ShieldCheck className="w-5 h-5" strokeWidth={2} /> Confirm it&rsquo;s me
        </PrimaryButton>
        {session.error && <p role="status" className="mt-3 text-sm/[140%] text-danger">{session.error}</p>}
      </Step>
    );
  }

  if (needVerified && !status.verified) return <VerifyStep />;
  return <>{children}</>;
}

function LoadFailed({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Step title="We couldn't reach GoodDrops" body="Your connection may have dropped. Anything you typed is saved on this phone, so nothing is lost.">
      <PrimaryButton busy={busy} busyLabel="Trying again" onClick={async () => { setBusy(true); try { await onRetry(); } finally { setBusy(false); } }}>
        <RotateCw className="w-5 h-5" strokeWidth={2} /> Try again
      </PrimaryButton>
    </Step>
  );
}

function VerifyStep() {
  const v = useVerification();
  // When the face check completes, ask the page to re-read who this is.
  useEffect(() => {
    if (v.status === "verified") window.dispatchEvent(new Event("gd:session-changed"));
  }, [v.status]);
  return (
    <Step title="Verify your account first" body="Prizes go to verified players only. It's a quick face check with GoodDollar, and it's free.">
      <PrimaryButton onClick={() => v.setIsVerifying(true)}>
        <ShieldCheck className="w-5 h-5" strokeWidth={2} /> Verify now
      </PrimaryButton>
      <VerificationModal isOpen={v.isVerifying} onClose={() => v.setIsVerifying(false)} fvLink={v.fvLink} status={v.status} onRefresh={v.refresh} linkedRoot={v.linkedRoot} />
    </Step>
  );
}

function Step({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <div className={CARD}>
      <p className="text-xl/none text-heading">{title}</p>
      <p className="mt-3 text-sm/[150%] text-nav-muted max-w-[52ch]">{body}</p>
      <div className="mt-6 sm:max-w-80">{children}</div>
    </div>
  );
}

export function Notice({ icon, title, body }: { icon?: React.ReactNode; title: string; body: string }) {
  return (
    <div className={clsx(CARD, "flex items-start gap-4")}>
      {icon && <span className="w-10 h-10 rounded-full bg-surface text-heading flex items-center justify-center shrink-0">{icon}</span>}
      <div className="min-w-0">
        <p className="text-xl/none text-heading">{title}</p>
        <p className="mt-3 text-sm/[150%] text-nav-muted">{body}</p>
      </div>
    </div>
  );
}

/** The "thanks, it's in" state. */
export function Done({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className={clsx(CARD, "flex flex-col items-center text-center py-10")}>
      <span className="success-pop w-14 h-14 rounded-full bg-brand-soft text-brand flex items-center justify-center">
        <Check className="w-7 h-7" strokeWidth={2} />
      </span>
      <p className="mt-5 text-xl/none text-heading">{title}</p>
      <p className="mt-3 text-sm/[150%] text-nav-muted max-w-[44ch]">{body}</p>
      {children}
    </div>
  );
}

function GateSkeleton() {
  return (
    <div className={CARD} aria-busy="true" aria-label="Loading">
      <div className="h-5 w-44 rounded-full bg-surface animate-pulse" />
      <div className="mt-4 h-4 w-full max-w-md rounded-full bg-surface animate-pulse" />
      <div className="mt-6 h-14 w-full sm:w-80 rounded-full bg-surface animate-pulse" />
    </div>
  );
}

export function PrimaryButton({ onClick, busy, busyLabel, disabled, type = "button", children }: {
  onClick?: () => void; busy?: boolean; busyLabel?: string; disabled?: boolean; type?: "button" | "submit"; children: React.ReactNode;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className="w-full h-14 rounded-full bg-brand text-white text-base/none cursor-pointer flex items-center justify-center gap-2
        motion-safe:transition-colors hover:bg-brand/90 disabled:bg-[#A4A4A4] disabled:cursor-not-allowed disabled:hover:bg-[#A4A4A4]"
    >
      {busy ? <><Loader2 className="w-5 h-5 animate-spin" />{busyLabel && <span>{busyLabel}</span>}</> : children}
    </button>
  );
}

/** A labelled question wrapper. */
export function Field({ label, hint, optional, htmlFor, children }: {
  label: string; hint?: string; optional?: boolean; htmlFor?: string; children: React.ReactNode;
}) {
  const Tag = htmlFor ? "label" : "div";
  return (
    <div className="flex flex-col gap-3">
      <Tag {...(htmlFor ? { htmlFor } : {})} className="text-base/[130%] text-heading">
        {label}
        {optional && <span className="text-nav-muted"> (optional)</span>}
      </Tag>
      {hint && <p className="-mt-1 text-sm/[140%] text-nav-muted">{hint}</p>}
      {children}
    </div>
  );
}

/** Pick one of a few answers, as pills. */
export function Choices({ name, options, value, onChange, disabled }: {
  name: string; options: { id: string; label: string }[]; value: string; onChange: (v: string) => void; disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.id)}
            className={clsx(
              "min-h-11 px-4 py-2.5 rounded-full border text-sm/[130%] text-left cursor-pointer flex items-center gap-2",
              "motion-safe:transition-colors disabled:cursor-wait",
              on ? "border-brand bg-brand-soft text-heading" : "border-line bg-white text-heading hover:bg-surface",
            )}
          >
            {on && <Check className="w-4 h-4 shrink-0 text-brand" strokeWidth={2} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export const INPUT = `w-full h-14 rounded-full bg-surface px-5 text-base/none text-heading placeholder:text-nav-muted
  border border-transparent outline-none motion-safe:transition-colors focus:border-brand disabled:opacity-60`;

export const TEXTAREA = `w-full rounded-3xl bg-surface px-5 py-4 text-base/[150%] text-heading placeholder:text-nav-muted
  border border-transparent outline-none resize-none motion-safe:transition-colors focus:border-brand disabled:opacity-60`;

/** One prize line: label on the left, G$ on the right. */
export function PrizeRow({ label, amount, note }: { label: string; amount: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-3 border-b border-line last:border-b-0">
      <span className="min-w-0 text-sm/[140%] text-heading">
        {label}
        {note && <span className="block text-nav-muted">{note}</span>}
      </span>
      <span className="text-sm/none text-heading tabular-nums whitespace-nowrap">{amount}</span>
    </div>
  );
}

/**
 * POST that rides the wallet session. If the session ran out while the player
 * was typing, ask them to confirm once and send again, so nothing they wrote is
 * lost. Resolves to the response, or null when they didn't confirm.
 */
export function useSessionPost() {
  const { address } = useAccount();
  const session = useWalletSession(address);
  return useCallback(async (url: string, body: unknown): Promise<Response | null> => {
    const send = () => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const res = await send();
    if (res.status !== 401) return res;
    const err = (await res.clone().json().catch(() => ({}))) as { code?: string };
    if (err.code !== "no_session") return res;
    if (!(await session.verify())) return null;
    return send();
  }, [session]);
}

/**
 * A draft kept on this phone, per wallet, so a refresh or a lost connection
 * never wipes what someone typed. Cleared once the form is sent.
 */
export function useDraft<T>(key: string | null, initial: T) {
  const [value, setValue] = useState<T>(initial);
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    if (!key || loaded.current === key) return;
    loaded.current = key;
    try {
      const raw = localStorage.getItem(key);
      setValue(raw ? { ...initial, ...(JSON.parse(raw) as T) } : initial);
    } catch { setValue(initial); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (!key || loaded.current !== key) return;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  }, [key, value]);
  const clear = useCallback(() => {
    if (key) try { localStorage.removeItem(key); } catch { /* ignore */ }
  }, [key]);
  return [value, setValue, clear] as const;
}

/** Shown when someone closes or turns down the "confirm it's you" step while sending. */
export const NOT_CONFIRMED = "We need you to confirm it's you before sending. What you wrote is saved here. Tap send to try again.";

/** Pulls a friendly message out of an API error body. */
export async function errorFrom(res: Response, fallback: string): Promise<string> {
  return (await errorBody(res, fallback)).error;
}

/** The message and the machine code (e.g. "window" when the form opened or closed meanwhile). */
export async function errorBody(res: Response, fallback: string): Promise<{ error: string; code?: string }> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
  return {
    error: typeof body.error === "string" && body.error ? body.error : fallback,
    code: typeof body.code === "string" ? body.code : undefined,
  };
}
