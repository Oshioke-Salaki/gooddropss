"use client";
import { useAccount } from "wagmi";
import { Lock, ShieldCheck } from "lucide-react";
import { Button, Card, Hint } from "@/components/admin/ui";
import { isOwnerAddress } from "@/lib/admins";
import { useWalletSession } from "@/hooks/useWalletSession";

/**
 * Pages about money are for the owner, or for the wallets `allow` names. Other
 * admins see a lock; an allowed one confirms their wallet once (a 30-day session), because the server only
 * hands this data to a browser that has proven it holds that wallet.
 */
export function OwnerGate({ what, allow = isOwnerAddress, children }: { what: string; allow?: (address?: string | null) => boolean; children: React.ReactNode }) {
  const { address } = useAccount();
  const allowed = allow(address);
  const { verified, checking, verify, verifying, error } = useWalletSession(allowed ? address : undefined);

  if (!allowed) {
    return (
      <Notice icon={<Lock className="w-6 h-6" strokeWidth={1.75} />} title="This page is private"
        body={`Your wallet can't open ${what}.`} />
    );
  }
  if (checking) return null;
  if (!verified) {
    return (
      <Notice icon={<ShieldCheck className="w-6 h-6" strokeWidth={1.75} />} title="Confirm it's you"
        body="Sign once with your wallet to open this page on this device. It stays open for 30 days.">
        <Button variant="primary" busy={verifying} onClick={() => void verify()}>{verifying ? "Check your wallet…" : "Confirm with wallet"}</Button>
        <Hint text={error} tone="bad" />
      </Notice>
    );
  }
  return <>{children}</>;
}

function Notice({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: string; children?: React.ReactNode }) {
  return (
    <Card className="max-w-[420px] mx-auto flex flex-col items-center text-center gap-y-4 p-8">
      <span className="w-14 h-14 rounded-full bg-surface flex items-center justify-center text-heading">{icon}</span>
      <p className="text-xl/none text-heading">{title}</p>
      <p className="text-sm/[145%] text-nav-muted">{body}</p>
      {children}
    </Card>
  );
}
