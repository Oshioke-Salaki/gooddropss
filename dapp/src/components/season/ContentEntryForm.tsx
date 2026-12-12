"use client";
import { useState } from "react";
import clsx from "clsx";
import { Send } from "lucide-react";
import {
  CONTENT_CATEGORIES, CONTENT_FOLLOWS, CONTENT_TAGS, ENTRIES_PER_CATEGORY, cleanHandle, normalizePostUrl, postId, type ContentEntry,
} from "@/lib/seasonForms";
import { track } from "@/lib/analytics";
import {
  CARD, Choices, Field, INPUT, NOT_CONFIRMED, PrimaryButton, errorBody, useDraft, useSessionPost,
} from "@/components/season/SeasonForm";

/** One content competition entry: category, post link, X username. */
interface Draft { category: string; url: string; handle: string; tagged: boolean; follows: boolean }

/**
 * `onCheck` re-reads the player's entries from the server (null if it can't):
 * used when the reply to a send was lost, to tell "it went in" from "it didn't".
 * `onWindowChanged` runs when entries opened or closed while the page was open.
 */
export function EntryForm({ address, entries, onSaved, onCheck, onWindowChanged }: {
  address: string; entries: ContentEntry[]; onSaved: (e: ContentEntry[]) => void;
  onCheck: () => Promise<ContentEntry[] | null>; onWindowChanged: () => void;
}) {
  // The X handle is kept after sending, since it's the same for every entry.
  const lastHandle = entries.length ? entries[entries.length - 1].handle : "";
  const [d, setD, clearDraft] = useDraft<Draft>(`gd:season:content:${address}`, { category: "", url: "", handle: lastHandle, tagged: false, follows: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const post = useSessionPost();

  const used = (c: string) => entries.filter((e) => e.category === c).length;
  const full = (c: string) => used(c) >= ENTRIES_PER_CATEGORY;
  const allFull = CONTENT_CATEGORIES.every((c) => full(c.id));

  const url = normalizePostUrl(d.url);
  const handle = cleanHandle(d.handle);
  const dup = !!url && entries.some((e) => postId(e.url) === postId(url));
  const urlHint = d.url.trim() && !url ? "Paste the link to your post on X. It has /status/ in it." : dup ? "You've already entered this post." : "";
  const handleHint = d.handle.trim() && !handle ? "That doesn't look like an X username." : "";
  const canSend = !!d.category && !full(d.category) && !!url && !dup && !!handle && d.tagged && d.follows && !busy;

  const set = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setError(""); setSent(false); };

  // Did this post make it in? Asked when the server's reply was lost or it says
  // "already entered", which is also what a retry of our own saved entry gets.
  async function landed(link: string): Promise<boolean> {
    const fresh = await onCheck().catch(() => null);
    return !!fresh && fresh.some((e) => postId(e.url) === postId(link));
  }

  function succeed(category: string, next?: ContentEntry[]) {
    track("season_content_sent", { category });
    clearDraft();
    setD({ category: "", url: "", handle: d.handle, tagged: false, follows: d.follows });
    setSent(true);
    if (next) onSaved(next);
  }

  async function submit() {
    if (!canSend || !url) return;
    const link = url;
    const category = d.category;
    setBusy(true); setError(""); setSent(false);
    try {
      const res = await post("/api/season/content", { category, url: d.url, handle: d.handle, tagged: d.tagged, follows: d.follows });
      if (!res) { setError(NOT_CONFIRMED); return; }
      if (!res.ok) {
        const e = await errorBody(res, "Couldn't send. Your entry is saved here; try again.");
        if (e.code === "duplicate" && (await landed(link))) { succeed(category); return; }
        setError(e.error);
        if (e.code === "window") onWindowChanged();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { entries?: ContentEntry[] };
      succeed(category, Array.isArray(body.entries) ? body.entries : undefined);
    } catch {
      if (await landed(link)) { succeed(category); return; }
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

      <div className="rounded-3xl bg-surface p-5 flex flex-col gap-4">
        <p className="text-sm/[140%] text-heading">Entries are only considered if both are true:</p>
        <Check checked={d.tagged} onChange={(v) => set({ tagged: v })} disabled={busy}>
          My post tags <Handles list={CONTENT_TAGS} />, and it&rsquo;s my own work.
        </Check>
        <Check checked={d.follows} onChange={(v) => set({ follows: v })} disabled={busy}>
          I follow <Handles list={CONTENT_FOLLOWS} /> on X.
        </Check>
      </div>

      <div className="flex flex-col gap-3">
        <p role="status" aria-live="polite" className={clsx("text-sm/[140%] text-danger", !error && "sr-only")}>{error}</p>
        <div className="sm:max-w-80">
          <PrimaryButton type="submit" busy={busy} busyLabel="Sending" disabled={!canSend}>
            <Send className="w-5 h-5" strokeWidth={2} /> Enter my post
          </PrimaryButton>
        </div>
        <p className="text-sm/[140%] text-nav-muted">Up to {ENTRIES_PER_CATEGORY} entries in each category. Each post can be entered once.</p>
      </div>
    </form>
  );
}

function Check({ checked, onChange, disabled, children }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: React.ReactNode;
}) {
  return (
    <label className="flex items-start gap-3 cursor-pointer select-none">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled}
        className="mt-0.5 w-5 h-5 shrink-0 accent-brand cursor-pointer" />
      <span className="text-sm/[150%] text-heading">{children}</span>
    </label>
  );
}

/** "@a, @b and @c", each bold. */
export function Handles({ list }: { list: readonly string[] }) {
  return (
    <>
      {list.map((h, i) => (
        <span key={h}>
          {i > 0 && (i === list.length - 1 ? " and " : ", ")}
          <b className="font-medium text-brand">@{h}</b>
        </span>
      ))}
    </>
  );
}
