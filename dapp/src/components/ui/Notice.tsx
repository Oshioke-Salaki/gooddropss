"use client";
import { AlertCircle, CheckCircle2, Info, Loader2, RotateCw } from "lucide-react";
import { PausedError } from "@/lib/paused";

// One look for every message on money screens (always-on, cashback): success,
// failure, warning or a heads-up. Errors interrupt screen readers; the rest wait.

export type Tone = "ok" | "err" | "warn" | "info";
export interface Msg { tone: Tone; text: string }

const TONE: Record<Tone, string> = {
  ok: "bg-[#E7F7EF] text-[#0E6B43]",
  err: "bg-danger/10 text-[#B3261E]",
  warn: "bg-[#FFF4E5] text-[#8A4B00]",
  info: "bg-brand-soft text-brand",
};

export function Notice({ tone, children, action, className = "" }: { tone: Tone; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "info" ? Info : AlertCircle;
  return (
    <div role={tone === "err" ? "alert" : "status"} className={`flex items-start gap-3 rounded-2xl px-4 py-3 text-sm/[140%] ${TONE[tone]} ${className}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export function RetryLink({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} className="flex shrink-0 cursor-pointer items-center gap-1.5 text-sm/[140%] underline underline-offset-2 disabled:opacity-60">
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCw className="h-3.5 w-3.5" strokeWidth={2} />} Try again
    </button>
  );
}

/** A wallet transaction that failed, in words: a cancel is not an error. */
export function walletErrorWords(e: unknown): string {
  const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? "";
  if (e instanceof PausedError) return e.message;
  return /reject|denied|cancel/i.test(m) ? "You cancelled in your wallet. Nothing changed." : "That didn't go through. Please try again.";
}
