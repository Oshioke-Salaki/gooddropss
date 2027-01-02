"use client";
import { useEffect } from "react";
import { useAccount } from "wagmi";
import { partnerByConnector } from "@/lib/partner";
import { notePartnerLink, partnerLinkVisit, reportPartnerWallet } from "@/lib/partnerClient";

// Headless, mounted app-wide. Notes which signed-in wallets came through a
// partner app, once a day per device, for /admin/partners. Someone who signed in before
// this existed is picked up the next time they open GoodDrops.
export function PartnerRecorder() {
  const { address, connector, isConnected } = useAccount();

  useEffect(() => { notePartnerLink(window.location.search); }, []);

  useEffect(() => {
    if (!isConnected || !address || !connector) return;
    const door = partnerByConnector(connector.id)?.id;
    const link = door ? null : partnerLinkVisit();
    if (door) reportPartnerWallet(door, "door", address);
    else if (link) reportPartnerWallet(link, "link", address);
  }, [address, connector, isConnected]);

  return null;
}
