"use client";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { WrappedScreen } from "@/components/wrapped/WrappedScreen";

/** Someone's shared Wrapped. Your own link shows the share buttons too. */
export function WrappedPublic({ address }: { address: string }) {
  const router = useRouter();
  const { address: me } = useAuth();
  const own = !!me && me.toLowerCase() === address;
  return <WrappedScreen address={address} own={own} onClose={() => router.push("/")} />;
}
