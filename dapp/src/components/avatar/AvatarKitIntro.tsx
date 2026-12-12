"use client";
import { useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { Sheet } from "@/components/ui/Sheet";
import { KitAvatar, decodeAll } from "@/components/avatar/KitAvatar";
import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";
import { isKitId, kitLayers, randomLook, startingLook, type KitLook } from "@/lib/avatarKit";
import { parseAvatarId } from "@/lib/avatars";
import { waitForQuiet } from "@/lib/quietMoment";
import { track } from "@/lib/analytics";

// Tells people who still wear an explorer avatar that they can now build their
// own. "Later" asks again in a few days; saving a built look ends it for good
// (their avatar is no longer an explorer). People with no avatar yet meet the
// studio in onboarding instead, and nothing changes for anyone signed out:
// explorers keep drawing exactly as before.

const KEY = (a: string) => `gd:avatar-kit-intro:${a.toLowerCase()}`;
const LATER_MS = 3 * 24 * 60 * 60 * 1000;
const HIDDEN_ON = ["/admin", "/auth", "/switch-to-email", "/renew", "/qa", "/drop/"];

function read(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function write(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }

/** Has this wallet already answered (built one, or "Later" recently)? */
function answered(address: string): boolean {
  const v = read(KEY(address));
  return !!v && Date.now() - Number(v) < LATER_MS;
}

/** A seeded generator, so the looks shown are the same for the same person. */
function seeded(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 2 ** 32; return seed / 2 ** 32; };
}

export function AvatarKitIntro() {
  const { address, isConnected } = useAccount();
  const { ready, authenticated } = useAuth();
  const pathname = usePathname();
  const profile = useProfile(address);
  const [open, setOpen] = useState(false);

  const explorer = parseAvatarId(profile?.avatar);
  const hidden = HIDDEN_ON.some((p) => pathname.startsWith(p)) || /^\/events\/[^/]+\/screen/.test(pathname);
  const eligible = ready && authenticated && isConnected && !!address && !hidden
    && !!explorer && !isKitId(profile?.avatar);

  useEffect(() => {
    if (!eligible || open || !address || answered(address)) return;
    // After the other prompts (take back G$ waits 4s), never on top of them.
    return waitForQuiet(7000, () => { setOpen(true); track("avatar_intro", { action: "shown" }); });
  }, [eligible, open, address]);

  // Switching wallets closes it.
  const [shownFor, setShownFor] = useState<string | undefined>();
  useEffect(() => {
    if (!open) return;
    if (shownFor && shownFor !== address) setOpen(false);
    else setShownFor(address);
  }, [open, address, shownFor]);

  // A few looks in their own skin tone, both bodies, cycling.
  const looks = useMemo<KitLook[]>(() => {
    if (!address || !explorer) return [];
    const base = startingLook(null, address, explorer);
    const rand = seeded(parseInt(address.slice(2, 10), 16));
    return ["a", "b", "a", "b"].map((face) => ({ ...randomLook(0, rand), face, tone: base.tone, beard: face === "b" ? "none" : "goatee", hat: "none" }));
  }, [address, explorer]);
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!open || looks.length < 2) return;
    void decodeAll(looks.flatMap((l) => kitLayers(l, 512)));
    const t = setInterval(() => setI((n) => (n + 1) % looks.length), 1700);
    return () => clearInterval(t);
  }, [open, looks]);

  if (!open || !address || !looks.length) return null;

  const later = () => { write(KEY(address), String(Date.now())); track("avatar_intro", { action: "later" }); setOpen(false); };
  const build = () => {
    // Counts as "Later" until they actually save a look (then they no longer
    // wear an explorer and this never shows again).
    write(KEY(address), String(Date.now()));
    track("avatar_intro", { action: "build" });
    setOpen(false);
    window.dispatchEvent(new CustomEvent("gd:editAvatar"));
  };

  return <AvatarKitIntroSheet looks={looks} index={i} onBuild={build} onLater={later} />;
}

/** The invite itself: cycling looks, a line about the upgrade, two choices. */
export function AvatarKitIntroSheet({ looks, index, onBuild, onLater }: {
  looks: KitLook[]; index: number; onBuild: () => void; onLater: () => void;
}) {
  return (
    <Sheet title="Build your hunter" onClose={onLater} width={420}>
      <div className="pt-6 flex flex-col items-center text-center">
        <KitAvatar look={looks[index]} size={512} live className="w-[160px] h-[160px] shadow-[0_14px_34px_-14px_rgba(18,22,7,0.4)]" />
        <p className="mt-6 text-[15px]/[150%] text-nav-muted max-w-[320px]">
          Avatars just got a big upgrade. Pick your skin tone, hair, outfit, hat and hunting gear, then show off your hunter card on X.
        </p>
        <button
          type="button"
          onClick={onBuild}
          className="mt-7 w-full h-12 rounded-full bg-brand text-white text-[15px]/none cursor-pointer
            motion-safe:transition-[background-color,transform] hover:bg-brand/90 motion-safe:active:scale-[0.98]"
        >
          Build my avatar
        </button>
        <button
          type="button"
          onClick={onLater}
          className="mt-2 h-11 px-5 rounded-full text-[15px]/none text-heading cursor-pointer hover:bg-surface motion-safe:transition-colors"
        >
          Later
        </button>
      </div>
    </Sheet>
  );
}
