"use client";
import { useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { m, AnimatePresence } from "framer-motion";
import { ArrowRight, Check, Loader2 } from "lucide-react";
import { Sheet } from "@/components/ui/Sheet";
import { FIELD } from "@/components/LandmarkCreator";
import { useWalletSession } from "@/hooks/useWalletSession";
import { cleanLandmarkName, LANDMARK_NAME_MAX, LANDMARK_NAME_MIN } from "@/lib/landmarks";
import { RENAME_COPY, nameProblemHint } from "@/lib/landmarkNames";
import { fixLandmark, NeedsSessionError } from "@/lib/landmarkClient";
import { nearbyPlaces, sameAs, shortDistance } from "@/lib/placeFix";
import { haversineDistance } from "@/lib/utils";
import { track } from "@/lib/analytics";
import type { Landmark } from "@/types";

const PlaceMiniMap = dynamic(() => import("./PlaceMiniMap"), { ssr: false });

interface Props {
  address: string;
  /** The places to go through, fixed when the sheet opens. */
  places: Landmark[];
  /** Every live place, for nearby names and the map around each one. */
  landmarks: Landmark[];
  /** One place is sorted (renamed or removed). */
  onFixed: (id: string) => void;
  /** Closed before the end: bring it up again in a few days. */
  onLater: () => void;
  /** Went through all of them. */
  onFinished: (skippedAny: boolean) => void;
}

type Tally = { renamed: number; removed: number; skipped: number };

function addedAgo(unixSec: number): string {
  const days = Math.floor((Date.now() / 1000 - unixSec) / 86400);
  if (days < 1) return "today";
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.floor(days / 30);
  return `${months} month${months === 1 ? "" : "s"} ago`;
}

/**
 * One place per step: see it on a little map, give it a name people around
 * there would know, and move on. Every step can be skipped and the whole thing
 * put off; nothing here blocks the game.
 */
export function FixPlacesSheet({ address, places, landmarks, onFixed, onLater, onFinished }: Props) {
  const session = useWalletSession(address);
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "remove">("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");
  const tally = useRef<Tally>({ renamed: 0, removed: 0, skipped: 0 });
  const inputRef = useRef<HTMLInputElement>(null);

  const finished = i >= places.length;
  const place = finished ? null : places[i];
  const total = places.length;

  const around = useMemo(() => (place ? nearbyPlaces(place, landmarks) : []), [place, landmarks]);
  const clean = cleanLandmarkName(name);
  const lengthOk = clean.length >= LANDMARK_NAME_MIN && clean.length <= LANDMARK_NAME_MAX;
  const existing = place && lengthOk ? sameAs(place, clean, landmarks) : null;
  const problem = lengthOk && !existing ? nameProblemHint(clean) : "";
  const unchanged = !!place && clean.toLowerCase() === place.name.toLowerCase();
  const canSave = !!place && lengthOk && !problem && !unchanged && busy === "";

  function next(kind: keyof Tally) {
    tally.current[kind] += 1;
    setDir(1);
    setName("");
    setError("");
    setConfirmRemove(false);
    const after = i + 1;
    setI(after);
    if (after >= places.length) {
      track("placesfix_done", tally.current);
    }
  }

  /**
   * Run a change, confirming it's you first if this browser hasn't yet. False
   * when the player didn't confirm: nothing was saved and the step stays put.
   */
  async function withSession(run: () => Promise<unknown>): Promise<boolean> {
    if (!session.verified && !(await session.verify())) return false;
    try { await run(); return true; }
    catch (e) {
      // The session ran out between steps: confirm once more and retry.
      if (!(e instanceof NeedsSessionError)) throw e;
      if (!(await session.verify())) return false;
      await run();
      return true;
    }
  }

  async function save() {
    if (!place || !canSave) return;
    setBusy("save"); setError("");
    try {
      const ok = await withSession(() => existing
        ? fixLandmark(place.id, { action: "remove" })
        : fixLandmark(place.id, { action: "rename", name: clean }));
      if (!ok) return;
      onFixed(place.id);
      next(existing ? "removed" : "renamed");
    } catch (e) {
      setError((e as Error)?.message || "Couldn't save. Try again.");
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!place || busy) return;
    if (!confirmRemove) { setConfirmRemove(true); return; }
    setBusy("remove"); setError("");
    try {
      if (!(await withSession(() => fixLandmark(place.id, { action: "remove" })))) return;
      onFixed(place.id);
      next("removed");
    } catch (e) {
      setError((e as Error)?.message || "Couldn't remove it. Try again.");
    } finally {
      setBusy("");
    }
  }

  const close = () => (finished ? onFinished(tally.current.skipped > 0) : onLater());

  const hint = error
    ? { text: error, tone: "text-danger" }
    : session.error
      ? { text: session.error, tone: "text-danger" }
      : existing
        ? { text: `“${existing.name}” is already on the map here. Saving keeps that one and removes yours.`, tone: "text-nav-muted" }
        : problem
          ? { text: problem, tone: "text-streak" }
          : unchanged
            ? { text: "That's the name it has now. Try a clearer one.", tone: "text-streak" }
            : null;

  return (
    <Sheet
      title={finished ? "All done" : "Rename your places"}
      onClose={close}
      dismissible={busy === "" && !session.verifying}
      zIndex={2000}
      width={480}
      closeLabel={finished ? "Close" : "Later"}
      headerAction={finished ? undefined : (
        <button
          type="button"
          onClick={onLater}
          disabled={busy !== ""}
          className="shrink-0 h-8 px-4 rounded-full bg-surface text-sm/none text-heading cursor-pointer
            motion-safe:transition-colors hover:bg-nav-controls disabled:opacity-60"
        >
          Later
        </button>
      )}
    >
      {finished ? (
        <Finished tally={tally.current} onDone={() => onFinished(tally.current.skipped > 0)} />
      ) : place && (
        <>
          <div className="overflow-hidden -mx-6 px-6">
            <AnimatePresence mode="wait" initial={false} custom={dir}>
              <m.div
                key={place.id}
                initial={{ x: dir * 40, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: dir * -40, opacity: 0 }}
                transition={{ type: "spring", damping: 28, stiffness: 380 }}
                className="pt-3"
              >
                {total > 1 && (
                  <p className="text-xs/none text-nav-muted uppercase tracking-[0.08em]">Place {i + 1} of {total}</p>
                )}
                <p className={`text-sm/[145%] text-nav-muted ${total > 1 ? "mt-3" : ""}`}>
                  {RENAME_COPY[place.renameAsk?.reason ?? "unclear"].body(place.name)}
                </p>

                <div className="relative mt-4 h-40 rounded-2xl overflow-hidden bg-[#0F0F0F]">
                  <PlaceMiniMap place={place} label={clean || place.name} around={around} />
                </div>
                <p className="mt-2 px-1 text-xs/[140%] text-nav-muted truncate">
                  You added this {addedAgo(place.createdAt)}
                  {around[0] ? ` · ${shortDistance(haversineDistance(place.lat, place.lng, around[0].lat, around[0].lng))} from ${around[0].name}` : ""}
                </p>
              </m.div>
            </AnimatePresence>
          </div>

          <form className="flex flex-col" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="block mt-5">
              <span className="sr-only">New name for {place.name}</span>
              <input
                ref={inputRef}
                value={name}
                onChange={(e) => { setName(e.target.value); setError(""); setConfirmRemove(false); }}
                placeholder="A name people nearby know"
                maxLength={LANDMARK_NAME_MAX + 8}
                disabled={busy !== ""}
                enterKeyHint={i + 1 < total ? "next" : "done"}
                autoComplete="off"
                className={`${FIELD} h-14 text-base/none`}
              />
            </label>

            {around.length > 0 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto -mx-6 px-6 mt-3" role="group" aria-label="Names nearby">
                {around.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    disabled={busy !== ""}
                    onClick={() => { setName(l.name); setError(""); inputRef.current?.focus(); }}
                    className="shrink-0 max-w-[240px] truncate rounded-full border border-line px-3.5 py-2.5 text-sm/none text-heading
                      cursor-pointer motion-safe:transition-colors hover:border-brand hover:text-brand disabled:opacity-60"
                  >
                    {l.name}
                  </button>
                ))}
              </div>
            )}

            <p role="status" aria-live="polite" className={`min-h-[2.6em] mt-3 px-5 text-sm/[130%] ${hint?.tone ?? ""}`}>
              {hint?.text ?? ""}
            </p>

            <button
              type="submit"
              disabled={!canSave || session.verifying}
              className="mt-2 w-full h-12 rounded-full bg-brand text-white text-base/none flex items-center justify-center gap-2
                cursor-pointer motion-safe:transition-colors hover:bg-brand/90
                disabled:bg-[#A4A4A4] disabled:cursor-not-allowed disabled:hover:bg-[#A4A4A4]"
            >
              {busy === "save" || session.verifying
                ? <><Loader2 className="w-5 h-5 animate-spin" /> {session.verifying ? "Confirm in your wallet…" : "Saving…"}</>
                : <>{existing ? "Use the one on the map" : "Save"}{i + 1 < total && <ArrowRight className="w-5 h-5" strokeWidth={2} />}</>}
            </button>

            <div className="mt-3 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => next("skipped")}
                disabled={busy !== ""}
                className="h-10 px-3 -ml-3 rounded-full text-sm/none text-nav-muted cursor-pointer
                  motion-safe:transition-colors hover:text-heading disabled:opacity-60"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => void remove()}
                disabled={busy !== ""}
                className={`h-10 px-3 -mr-3 rounded-full text-sm/none cursor-pointer motion-safe:transition-colors disabled:opacity-60 ${
                  confirmRemove ? "text-danger" : "text-nav-muted hover:text-danger"
                }`}
              >
                {busy === "remove" ? "Removing…" : confirmRemove ? "Tap again to remove it" : "It's not a real place"}
              </button>
            </div>

            {!session.verified && (
              <p className="mt-2 text-xs/[140%] text-nav-muted text-center">
                Your first save asks you to confirm in your wallet. It&apos;s free.
              </p>
            )}
          </form>

          {total > 1 && (
            <div className="flex justify-center gap-1.5 mt-4" aria-hidden>
              {places.map((p, k) => (
                <span
                  key={p.id}
                  className={`h-1.5 rounded-full motion-safe:transition-all motion-safe:duration-300 ${
                    k === i ? "w-6 bg-brand" : k < i ? "w-1.5 bg-brand/40" : "w-1.5 bg-line"
                  }`}
                />
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

function Finished({ tally, onDone }: { tally: Tally; onDone: () => void }) {
  const parts = [
    tally.renamed && `${tally.renamed} renamed`,
    tally.removed && `${tally.removed} removed`,
  ].filter(Boolean).join(", ");
  return (
    <div className="flex flex-col items-center text-center pt-8">
      <span className="w-14 h-14 rounded-full bg-brand-soft text-brand flex items-center justify-center">
        <Check className="w-7 h-7" strokeWidth={2} />
      </span>
      <p className="mt-5 text-xl/none text-heading">
        {tally.renamed + tally.removed > 0 ? "Thanks, that helps everyone" : "No changes made"}
      </p>
      <p className="mt-3 text-sm/[150%] text-nav-muted max-w-[320px]">
        {parts ? `${parts}. ` : ""}
        {tally.skipped > 0
          ? `We'll remind you about the ${tally.skipped === 1 ? "one" : tally.skipped} you skipped in a few days.`
          : "Players near you can now find these spots by name."}
      </p>
      <button
        type="button"
        onClick={onDone}
        className="mt-8 w-full h-12 rounded-full bg-brand text-white text-base/none flex items-center justify-center
          cursor-pointer motion-safe:transition-colors hover:bg-brand/90"
      >
        Done
      </button>
    </div>
  );
}
