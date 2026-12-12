"use client";
import { useCallback, useEffect, useState } from "react";
import { useSignMessage } from "wagmi";
import { AnimatePresence, m } from "framer-motion";
import { Check, Download, Loader2, X } from "lucide-react";
import { AvatarStudio } from "@/components/avatar/AvatarStudio";
import { decodeAll } from "@/components/avatar/KitAvatar";
import { ShellAction, ShellClose, StudioShell } from "@/components/avatar/StudioShell";
import { fetchCard, renderPicture, savePicture, savesViaSheet, shareOnX } from "@/components/avatar/avatarShare";
import { kitId, kitLayers, lockedIn, startingLook, type KitLook } from "@/lib/avatarKit";
import { resolveAvatar } from "@/lib/avatars";
import { useProfile, refreshProfile } from "@/hooks/useProfile";
import { track } from "@/lib/analytics";
import { lookPost } from "@/lib/hunterCard";
import { XLogo } from "@/components/ui/XLogo";

/** Drops this person has found (identity-wide), for earned items. 0 until known. */
function useFinds(address: string): number {
  const [finds, setFinds] = useState(0);
  useEffect(() => {
    let live = true;
    fetch(`/api/hunter?address=${address.toLowerCase()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && typeof d?.claims === "number") setFinds(d.claims); })
      .catch(() => {});
    return () => { live = false; };
  }, [address]);
  return finds;
}

/**
 * The avatar studio, start to finish: build a look, save it (a short signed
 * message, no fees), then share it. Two modes:
 *   edit        Close / Save, then the share step
 *   onboarding  Skip / Next, then the share step with Continue (`onSaved`
 *               moves the setup along)
 */
export function AvatarFlow({
  address, mode = "edit", onClose, onSaved,
}: {
  address: string;
  mode?: "edit" | "onboarding";
  onClose: () => void;
  onSaved?: () => void;
}) {
  const profile = useProfile(address);
  const finds = useFinds(address);
  const { signMessageAsync } = useSignMessage();

  const saved = profile?.avatar ?? "";
  const [look, setLook] = useState<KitLook>(() => startingLook(saved, address, resolveAvatar(saved, address)));
  // The profile can land after we open: until they touch anything, follow it.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched) setLook(startingLook(saved, address, resolveAvatar(saved, address)));
  }, [saved, address, touched]);

  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");

  const id = kitId(look);
  const blocked = lockedIn(look, finds).length > 0;
  // Onboarding always saves (Next keeps this one); editing saves only a change.
  const canSave = !saving && !blocked && (mode === "onboarding" || id !== saved);

  const save = useCallback(async () => {
    if (!canSave) return;
    setSaving(true); setErr("");
    try {
      const timestamp = Date.now();
      const message = `GoodDrops: set avatar "${id}" at ${timestamp}`;
      const signature = await signMessageAsync({ message });
      const res = await fetch("/api/profile/avatar", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, avatar: id, signature, timestamp }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(d.error ?? "Couldn't save. Try again."); return; }
      refreshProfile(address);
      track("avatar_kit", { action: "saved" });
      setDone(true);
    } catch (e: unknown) {
      const msg = (e as { shortMessage?: string }).shortMessage ?? "";
      setErr(/reject|denied|cancel/i.test(msg) ? "" : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }, [canSave, id, signMessageAsync, address]);

  // After saving in onboarding, Continue (top right) is the way on.
  const left = mode === "onboarding"
    ? (done ? <span /> : <ShellClose onClick={onClose} disabled={saving} label="Skip"><span className="px-1.5">Skip</span></ShellClose>)
    : <ShellClose onClick={onClose} disabled={saving}><X className="w-5 h-5" /></ShellClose>;
  const right = done ? (
    mode === "onboarding" && onSaved ? <ShellAction onClick={onSaved}>Continue</ShellAction> : <span />
  ) : (
    <ShellAction onClick={save} disabled={!canSave}>
      {saving && <Loader2 className="w-4 h-4 animate-spin" />}
      {mode === "onboarding" ? "Next" : "Save"}
    </ShellAction>
  );

  return (
    // Onboarding stacks above the other setup sheets, as its sheet did.
    <StudioShell label="Your avatar" onClose={done && onSaved ? onSaved : onClose} dismissible={!saving} left={left} right={right}
      compact={done}
      zIndex={mode === "onboarding" ? 1600 : 1500}>
      <AnimatePresence initial={false}>
        {err && (
          <m.p
            role="alert"
            initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            className="absolute z-30 left-1/2 -translate-x-1/2 lg:left-[calc((100%-460px)/2)] max-w-[calc(100%-32px)] px-4 py-2.5
              rounded-full bg-white text-danger text-sm/none shadow-[0_6px_20px_-8px_rgba(18,22,7,0.3)] truncate"
            style={{ top: "calc(64px + env(safe-area-inset-top, 0px))" }}
          >
            {err}
          </m.p>
        )}
      </AnimatePresence>
      {done
        ? <ShareStep look={look} username={profile?.username} address={address} />
        : <AvatarStudio value={look} onChange={(next) => { setTouched(true); setLook(next); setErr(""); }} finds={finds} disabled={saving} />}
    </StudioShell>
  );
}


function ShareStep({ look, username, address }: { look: KitLook; username?: string | null; address: string }) {
  const fresh = kitId(look);
  // Fetch the card and draw the picture now, so a tap can open the share
  // sheet straight away (phones only allow it right after the tap).
  const [card, setCard] = useState<Blob | null>(null);
  const [cardUrl, setCardUrl] = useState<string | null>(null);
  const [picture, setPicture] = useState<Blob | null>(null);
  const [busy, setBusy] = useState<"x" | "pic" | null>(null);
  const [savedPic, setSavedPic] = useState(false);

  useEffect(() => {
    let live = true, url: string | null = null;
    fetchCard(address, fresh).then((b) => {
      if (!live || !b) return;
      url = URL.createObjectURL(b);
      setCard(b); setCardUrl(url);
    });
    decodeAll(kitLayers(look, 1024)).then(() => renderPicture(look)).then((p) => { if (live) setPicture(p); }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [address, fresh, look]);

  const onX = async () => {
    setBusy("x");
    try {
      const r = await shareOnX({ text: lookPost(username), address, card, fresh });
      if (r !== "cancelled") track("avatar_kit", { action: "shared", via: r === "shared" ? "sheet" : "x" });
    } finally { setBusy(null); }
  };
  const onPic = async () => {
    setBusy("pic");
    try {
      await savePicture(look, picture);
      track("avatar_kit", { action: "picture" });
      setSavedPic(true);
    } finally { setBusy(null); }
  };

  return (
    <div className="flex-1 lg:flex-none overflow-y-auto flex flex-col items-center justify-center px-5 lg:px-10 lg:pb-10 text-center"
      style={{ paddingTop: "calc(64px + env(safe-area-inset-top, 0px))", paddingBottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}>
      {/* The card they're about to post, exactly as it'll look. */}
      <m.div
        initial={{ scale: 0.9, opacity: 0, y: 12 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 24 }}
        className="w-full max-w-[520px] lg:max-w-[460px] aspect-[1200/630] rounded-2xl overflow-hidden bg-brand/10 shadow-[0_18px_40px_-18px_rgba(18,22,7,0.45)]"
      >
        {cardUrl
          ? <m.img src={cardUrl} alt="Your hunter card" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="w-full h-full object-cover" />
          : <div className="w-full h-full animate-pulse bg-brand/15" />}
      </m.div>

      <h2 className="mt-7 text-2xl/none text-heading">Your new look is live</h2>
      <p className="mt-3 text-[15px]/[145%] text-nav-muted max-w-[340px]">
        Here&apos;s your hunter card. Post it on X, or save the picture for your profile photo.
      </p>

      <div className="mt-7 w-full max-w-[360px] flex flex-col gap-3">
        <button
          type="button"
          onClick={onX}
          disabled={busy !== null}
          className="w-full h-12 rounded-full bg-heading text-white text-[15px]/none cursor-pointer
            flex items-center justify-center gap-2.5 motion-safe:transition-[background-color,transform]
            hover:bg-heading/90 motion-safe:active:scale-[0.98] disabled:opacity-70 disabled:cursor-wait"
        >
          {busy === "x" ? <Loader2 className="w-4 h-4 animate-spin" /> : <XLogo className="w-4 h-4" />}
          Share on X
        </button>
        <button
          type="button"
          onClick={onPic}
          disabled={busy !== null}
          className="w-full h-12 rounded-full bg-white text-heading text-[15px]/none cursor-pointer
            shadow-[0_2px_10px_-4px_rgba(18,22,7,0.25)] flex items-center justify-center gap-2
            motion-safe:transition-transform motion-safe:active:scale-[0.98] disabled:opacity-70 disabled:cursor-wait"
        >
          {busy === "pic" ? <Loader2 className="w-4 h-4 animate-spin" />
            : savedPic ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          {savedPic ? "Picture saved" : savesViaSheet() ? "Save picture" : "Download picture"}
        </button>
      </div>
    </div>
  );
}
