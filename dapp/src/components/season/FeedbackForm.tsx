"use client";
import { useMemo, useState } from "react";
import clsx from "clsx";
import { Send } from "lucide-react";
import { ANSWER_MAX, ANSWER_MIN, questionsFor, type FeedbackKind, type Question } from "@/lib/seasonForms";
import { track } from "@/lib/analytics";
import {
  CARD, Choices, Field, NOT_CONFIRMED, PrimaryButton, TEXTAREA, errorBody, useDraft, useSessionPost,
} from "@/components/season/SeasonForm";

/** The feedback challenge's questions for one form, kept as a draft until sent. */
/**
 * `onSent` runs once the answers are in (or were already in). `onWindowChanged`
 * runs when the challenge opened or closed while the page was open, so the page
 * can re-read its status and show the right notice instead of the form.
 */
export function FeedbackForm({ kind, address, onSent, onWindowChanged }: {
  kind: FeedbackKind; address: string; onSent: () => void; onWindowChanged: () => void;
}) {
  const questions = questionsFor(kind);
  const empty = useMemo(() => Object.fromEntries(questions.map((q) => [q.id, ""])) as Record<string, string>, [questions]);
  const [answers, setAnswers, clearDraft] = useDraft(`gd:season:fb:${kind}:${address}`, empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const post = useSessionPost();

  const missing = questions.filter((q) => q.required && (q.choices ? !answers[q.id] : (answers[q.id] ?? "").trim().length < ANSWER_MIN));
  const canSend = missing.length === 0 && !busy;

  async function submit() {
    if (!canSend) return;
    setBusy(true); setError("");
    try {
      const res = await post("/api/season/feedback", { kind, answers });
      if (!res) { setError(NOT_CONFIRMED); return; } // answers are still here
      if (res.ok || res.status === 409) {
        clearDraft();
        track("season_feedback_sent", { kind });
        onSent();
        return;
      }
      const e = await errorBody(res, "Couldn't send. Your answers are saved here; try again.");
      setError(e.error);
      if (e.code === "window") onWindowChanged();
    } catch {
      setError("You seem to be offline. Your answers are saved here; try again when you're connected.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={clsx(CARD, "flex flex-col gap-8")} onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      {questions.map((q) => (
        <Question key={q.id} q={q} value={answers[q.id] ?? ""} disabled={busy}
          onChange={(v) => { setAnswers((a) => ({ ...a, [q.id]: v })); setError(""); }} />
      ))}

      <div className="flex flex-col gap-3">
        <p role="status" aria-live="polite" className={clsx("text-sm/[140%] text-danger", !error && "sr-only")}>{error}</p>
        <div className="sm:max-w-80">
          <PrimaryButton type="submit" busy={busy} busyLabel="Sending" disabled={!canSend}>
            <Send className="w-5 h-5" strokeWidth={2} /> Send my answers
          </PrimaryButton>
        </div>
        <p className="text-sm/[140%] text-nav-muted">
          {missing.length > 0
            ? `${missing.length} question${missing.length === 1 ? "" : "s"} left to answer.`
            : "One entry per person. Your answers are saved on this phone until you send them."}
        </p>
      </div>
    </form>
  );
}

function Question({ q, value, disabled, onChange }: { q: Question; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const id = `q-${q.id}`;
  if (q.choices) {
    return (
      <Field label={q.label} hint={q.hint} optional={!q.required}>
        <Choices name={q.label} options={q.choices} value={value} onChange={onChange} disabled={disabled} />
      </Field>
    );
  }
  const left = ANSWER_MAX - value.length;
  return (
    <Field label={q.label} hint={q.hint} optional={!q.required} htmlFor={id}>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={ANSWER_MAX}
        rows={3}
        disabled={disabled}
        placeholder="Type your answer"
        className={TEXTAREA}
      />
      {left < 100 && <p className="-mt-1 px-5 text-xs/none text-nav-muted text-right">{left} characters left</p>}
    </Field>
  );
}
