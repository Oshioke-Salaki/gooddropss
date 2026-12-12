"use client";
import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { AvatarFlow } from "@/components/avatar/AvatarFlow";

// The avatar studio. Mounted once (in Nav); opened from anywhere by dispatching
//   window.dispatchEvent(new CustomEvent("gd:editAvatar"))
// Saving signs a tiny message and stores the look's id on the profile: no
// uploads, no fees, no moderation. Then the share step: post it on X, or save
// the picture for a profile photo.
export function AvatarPicker() {
  const { address } = useAccount();
  const [open, setOpen] = useState(false);
  // A fresh studio each time it opens.
  const [session, setSession] = useState(0);

  useEffect(() => {
    const onOpen = () => { setSession((n) => n + 1); setOpen(true); };
    window.addEventListener("gd:editAvatar", onOpen);
    return () => window.removeEventListener("gd:editAvatar", onOpen);
  }, []);

  if (!open || !address) return null;
  return <AvatarFlow key={session} address={address} onClose={() => setOpen(false)} />;
}
