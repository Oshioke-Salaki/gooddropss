"use client";
import { OwnerGate } from "@/components/admin/OwnerGate";
import { AdminGate, AdminPage } from "@/components/admin/ui";
import { CashOutsCard } from "@/components/admin/CashOutsCard";
import { WithdrawalHistory } from "@/components/admin/WithdrawalHistory";
import { TopUpsCard } from "@/components/admin/TopUpsCard";

// Money in & out: naira in (Add money, GoodCash top-ups) and G$ out to banks
// (withdrawals). The owner's alone (OwnerGate).
export default function CashOutsPage() {
  return (
    <AdminGate>
      <AdminPage title="Money in & out" subtitle="Naira people turned into G$, and G$ they turned into naira in their own bank accounts, through GoodCash.">
        <OwnerGate what="Money in & out">
          <TopUpsCard />
          <CashOutsCard />
          <WithdrawalHistory />
        </OwnerGate>
      </AdminPage>
    </AdminGate>
  );
}
