"use client";
import { AdminGate, AdminPage } from "@/components/admin/ui";
import { OwnerGate } from "@/components/admin/OwnerGate";
import { canSeeMoney } from "@/lib/admins";
import { PlayerMoneyBody } from "@/components/admin/PlayerMoneyBody";

// Player check: paste a player's address before sending them more G$, and see
// what they did with the last G$ we sent. For the owner and the admin who sends
// top-ups; the owner's own money can't be looked up by anyone else.
export default function PlayerMoneyPage() {
  return (
    <AdminGate>
      <AdminPage title="Player check" subtitle="Before you send someone more G$, see what they did with the last G$ you sent.">
        <OwnerGate what="Player check" allow={canSeeMoney}><PlayerMoneyBody /></OwnerGate>
      </AdminPage>
    </AdminGate>
  );
}
