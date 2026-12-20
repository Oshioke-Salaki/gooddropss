"use client";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { WrappedFrame, WrappedScreen } from "@/components/wrapped/WrappedScreen";
import { WRAPPED_YEAR } from "@/lib/wrapped/stats";
import s from "@/components/wrapped/wrapped.module.css";

/**
 * /wrapped — your own GoodDrops year. Signed out, it asks you to sign in
 * rather than redirecting, so the page you land on is the page you asked for.
 */
export default function MyWrappedPage() {
  const router = useRouter();
  const { ready, authenticated, address, login } = useAuth();
  const close = () => router.push("/");

  if (ready && authenticated && address) return <WrappedScreen address={address} own onClose={close} />;
  return (
    <WrappedFrame onClose={close}>
      <img src="/treasure-chest-lg.png" alt="" className={ready ? undefined : s.bob} style={{ width: "calc(var(--u) * 34)" }} />
      <h1 className={s.centerTitle}>Your {WRAPPED_YEAR} on GoodDrops</h1>
      <p className={s.centerText}>Every drop you found, every step you took and the hunter you turned out to be.</p>
      {ready && (
        <button type="button" className={`${s.btn} ${s.btnMain} ${s.centerBtn}`} onClick={() => login()}>Sign in to see yours</button>
      )}
    </WrappedFrame>
  );
}
