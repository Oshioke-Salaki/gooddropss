"use client";
import { useAccount } from "wagmi";
import { Lock, ShieldCheck } from "lucide-react";
import { AdminGate, AdminPage, Button, Card, Hint } from "@/components/admin/ui";
import { CashOutsCard } from "@/components/admin/CashOutsCard";
import { WithdrawalHistory } from "@/components/admin/WithdrawalHistory";
import { TopUpsCard } from "@/components/admin/TopUpsCard";
import { isOwnerAddress } from "@/lib/admins";
import { useWalletSession } from "@/hooks/useWalletSession";

// Money in & out: naira in (Add money, GoodCash top-ups) and G$ out to banks
// (withdrawals). The owner's alone. Other admins see a lock; the owner confirms
// their wallet once (a 30-day session), because the server only hands out this
// data to a browser that has proven it holds the owner wallet.
export default function CashOutsPage() {
  return (
    <AdminGate>
      <AdminPage title="Money in & out" subtitle="Naira people turned into G$, and G$ they turned into naira in their own bank accounts, through GoodCash.">
        <OwnerOnly />
      </AdminPage>
    </AdminGate>
  );
}

function OwnerOnly() {
  const { address } = useAccount();
  const owner = isOwnerAddress(address);
  const { verified, checking, verify, verifying, error } = useWalletSession(owner ? address : undefined);

  if (!owner) {
    return (
      <Notice icon={<Lock className="w-6 h-6" strokeWidth={1.75} />} title="Only the owner can see this"
        body="Money in & out is visible to the GoodDrops owner wallet only." />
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
  return (
    <>
      <TopUpsCard />
      <CashOutsCard />
      <WithdrawalHistory />
    </>
  );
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
