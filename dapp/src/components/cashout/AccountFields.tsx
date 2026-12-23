"use client";
import { useEffect, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import type { Bank } from "@/lib/goodcash";
import type { SavedAccount } from "@/hooks/useCashOut";

// Typing in a bank account: pick the bank, type the number, see the bank's own
// name for it. Shared by withdrawing and by finishing a returned withdrawal.

export const INPUT = "w-full border border-line h-12 px-5 text-[15px]/none rounded-full placeholder:text-nav-muted text-heading outline-none focus:border-brand transition-colors disabled:opacity-60";

export interface NewAccount {
  bank: Bank | null; setBank: (b: Bank | null) => void;
  accountNumber: string; setAccountNumber: (v: string) => void;
  verifying: boolean; error: string;
  /** Set once the bank has confirmed the name. */
  account: SavedAccount | null;
}

export function useNewAccount(): NewAccount {
  const [bank, setBank] = useState<Bank | null>(null);
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setAccountName(""); setError("");
    if (!bank || accountNumber.length !== 10) return;
    let cancelled = false;
    setVerifying(true);
    fetch("/api/cashout/verify", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bankCode: bank.code, accountNumber }),
    })
      .then(async (r) => ({ ok: r.ok, d: await r.json().catch(() => ({})) }))
      .then(({ ok, d }) => { if (cancelled) return; if (ok && d.accountName) setAccountName(d.accountName); else setError(d.error ?? "We couldn't check that account. Try again."); })
      .catch(() => { if (!cancelled) setError("You seem to be offline."); })
      .finally(() => { if (!cancelled) setVerifying(false); });
    return () => { cancelled = true; setVerifying(false); };
  }, [bank, accountNumber]);
  return {
    bank, setBank, accountNumber, setAccountNumber, verifying, error,
    account: bank && accountName ? { bankCode: bank.code, bankName: bank.name, accountNumber, accountName } : null,
  };
}

export function AccountFields({ form, onPickBank }: { form: NewAccount; onPickBank: () => void }) {
  return (
    <>
      <div className="flex flex-col gap-3">
        <span className="text-sm/none text-nav-muted">Bank</span>
        <button type="button" onClick={onPickBank}
          className={`${INPUT} flex items-center justify-between text-left cursor-pointer`}>
          <span className={form.bank ? "text-heading truncate" : "text-nav-muted"}>{form.bank?.name ?? "Choose your bank"}</span>
          <ChevronDown className="w-5 h-5 text-nav-muted shrink-0" />
        </button>
      </div>
      <div className="flex flex-col gap-3">
        <label htmlFor="cashout-account" className="text-sm/none text-nav-muted">Account number</label>
        <div className="relative">
          <input id="cashout-account" inputMode="numeric" autoComplete="off" placeholder="10 digits" maxLength={10}
            value={form.accountNumber}
            onChange={(e) => form.setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10))}
            className={`${INPUT} pr-14 tracking-[0.08em]`} />
          {form.verifying && <Loader2 className="w-5 h-5 animate-spin text-nav-muted absolute top-1/2 right-5 -translate-y-1/2" />}
        </div>
      </div>
    </>
  );
}
