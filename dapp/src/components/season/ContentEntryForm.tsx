"use client";
import { useState } from "react";
import clsx from "clsx";
import { Send } from "lucide-react";
import {
  CONTENT_CATEGORIES, ENTRIES_PER_CATEGORY, cleanHandle, normalizePostUrl, type ContentEntry,
} from "@/lib/seasonForms";
import { track } from "@/lib/analytics";
import {
  CARD, Choices, Field, INPUT, PrimaryButton, errorFrom, useDraft, useSessionPost,
} from "@/components/season/SeasonForm";

/** One content competition entry: category, post link, X username. */
interface Draft { category: string; url: string; handle: string; agreed: boolean }

export function EntryForm({ address, entries, onSaved }: { address: string; entries: ContentEntry[]; onSaved: (e: ContentEntry[]) => void }) {
  // The X handle is kept after sending, since it's the same for every entry.
  const lastHandle = entries.length ? entries[entries.length - 1].handle : "";
  const [d, setD, clearDraft] = useDraft<Draft>(`gd:season:content:${address}`, { category: "", url: "", handle: lastHandle, agreed: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const post = useSessionPost();

  const used = (c: string) => entries.filter((e) => e.category === c).length;
  const full = (c: string) => used(c) >= ENTRIES_PER_CATEGORY;
  const allFull = CONTENT_CATEGORIES.every((c) => full(c.id));

  const url = normalizePostUrl(d.url);
  const handle = cleanHandle(d.handle);
  const dup = !!url && entries.some((e) => e.url === url);
  const urlHint = d.url.trim() && !url ? "Paste the link to the post itself, from X, TikTok or Instagram." : dup ? "You've already entered this post." : "";
  const handleHint = d.handle.trim() && !handle ? "That doesn't look like an X username." : "";
  const canSend = !!d.category && !full(d.category) && !!url && !dup && !!handle && d.agreed && !busy;

  const set = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setError(""); setSent(false); };

  async function submit() {
    if (!canSend) return;
    setBusy(true); setError("");
    try {
      const res = await post("/api/season/content", { category: d.category, url: d.url, handle: d.handle });
      if (!res) return;
      if (!res.ok) { setError(await errorFrom(res, "Couldn't send. Try again.")); return; }
      const body = (await res.json().catch(() => ({}))) as { entries?: ContentEntry[] };
      track("season_content_sent", { category: d.category });
      clearDraft();
      setD({ category: "", url: "", handle: d.handle, agreed: false });
      setSent(true);
      if (Array.isArray(body.entries)) onSaved(body.entries);
    } catch {
      setError("You seem to be offline. Your entry is saved here; try again when you're connected.");
    } finally {
      setBusy(false);
    }
  }

  if (allFull) {
    return (
      <div className={CARD}>
        <p className="text-xl/none text-heading">You&rsquo;ve used all your entries</p>
        <p className="mt-3 text-sm/[150%] text-nav-muted">That&rsquo;s {ENTRIES_PER_CATEGORY} in every category. Good luck!</p>
      </div>
    );
  }

  const options = CONTENT_CATEGORIES.filter((c) => !full(c.id)).map((c) => ({ id: c.id, label: c.label }));
  const picked = CONTENT_CATEGORIES.find((c) => c.id === d.category);

  return (
    <form className={clsx(CARD, "flex flex-col gap-8")} onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      {sent && (
        <p role="status" className="rounded-2xl bg-brand-soft px-5 py-4 text-sm/[140%] text-heading">
          Your entry is in. You can send another below.
        </p>
      )}

      <Field label="What are you entering?" hint={picked?.hint}>
        <Choices name="Category" options={options} value={full(d.category) ? "" : d.category} onChange={(v) => set({ category: v })} disabled={busy} />
      </Field>

      <Field label="Link to your post" htmlFor="post-url">
        <input id="post-url" type="url" inputMode="url" autoComplete="off" spellCheck={false}
          value={d.url} onChange={(e) => set({ url: e.target.value })} disabled={busy}
          placeholder="https://x.com/you/status/…" className={INPUT} aria-invalid={!!urlHint} />
        {urlHint && <p className="-mt-1 px-5 text-sm/[140%] text-danger">{urlHint}</p>}
      </Field>

      <Field label="Your X username" hint="We check that you follow GoodDrops and GoodCash." htmlFor="x-handle">
        <input id="x-handle" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false}
          value={d.handle} onChange={(e) => set({ handle: e.target.value })} disabled={busy}
          placeholder="@yourname" className={INPUT} aria-invalid={!!handleHint} />
        {handleHint && <p className="-mt-1 px-5 text-sm/[140%] text-danger">{handleHint}</p>}
      </Field>

      <label className="flex items-start gap-3 cursor-pointer select-none">
        <input type="checkbox" checked={d.agreed} onChange={(e) => set({ agreed: e.target.checked })} disabled={busy}
          className="mt-0.5 w-5 h-5 shrink-0 accent-brand cursor-pointer" />
        <span className="text-sm/[150%] text-heading">
          I follow GoodDrops and GoodCash on X, I tagged both in my post, and the post is my own.
        </span>
      </label>

      <div className="flex flex-col gap-3">
        <p role="status" aria-live="polite" className={clsx("text-sm/[140%] text-danger", !error && "sr-only")}>{error}</p>
        <div className="sm:max-w-80">
          <PrimaryButton type="submit" busy={busy} disabled={!canSend}>
            <Send className="w-5 h-5" strokeWidth={2} /> Enter my post
          </PrimaryButton>
        </div>
        <p className="text-sm/[140%] text-nav-muted">Up to {ENTRIES_PER_CATEGORY} entries in each category. Each post can be entered once.</p>
      </div>
    </form>
  );
}
