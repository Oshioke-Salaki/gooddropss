"use client";
import { useEffect } from "react";
import { useAccount } from "wagmi";
import { isValoraBrowser, pairedWithValora } from "@/lib/valora";
import { countValoraOpen, reportValoraWallet } from "@/lib/valoraClient";

// Headless, mounted app-wide. Notes which signed-in wallets came through Valora,
// once per visit, so /admin/valora can show what they do. Someone who connected
// before this existed is picked up the next time they open GoodDrops.
export function ValoraRecorder() {
  const { address, connector, isConnected } = useAccount();

  useEffect(() => { if (isValoraBrowser()) countValoraOpen(); }, []);

  useEffect(() => {
    // While a saved session is restoring, the connector isn't ready to be asked.
    if (!isConnected || !address || typeof connector?.getProvider !== "function") return;
    let on = true;
    void pairedWithValora(connector).then((paired) => {
      if (!on) return;
      if (paired) reportValoraWallet(address, "wallet");
      else if (connector.id !== "walletConnect" && isValoraBrowser()) reportValoraWallet(address, "other");
    });
    return () => { on = false; };
  }, [address, connector, isConnected]);

  return null;
}
