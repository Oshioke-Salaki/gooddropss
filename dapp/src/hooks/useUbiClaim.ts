"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAccount, usePublicClient, useWalletClient } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { useIdentitySDK } from "@goodsdks/identity-sdk";
import { makeClaimSDK, makeIdentitySDK } from "@/lib/goodSdk";
import { friendlyUbiError } from "@/lib/claimErrors";

export type UbiStatus = "loading" | "can_claim" | "already_claimed" | "not_whitelisted" | "error";

export type UbiState = {
  status: UbiStatus;
  /** Today's claimable amount (wei), when the SDK reports one. */
  entitlement: bigint | null;
  claiming: boolean;
  /** Amount claimed in this session, for the success line. */
  claimed: bigint | null;
  error: string;
};

const INITIAL: UbiState = { status: "loading", entitlement: null, claiming: false, claimed: null, error: "" };

// One shared state per address, so the load-time prompt and the wallet modal
// show the same thing: claim in one, the other already says "claimed".
const states = new Map<string, UbiState>();
const listeners = new Set<() => void>();
const loading = new Map<string, Promise<void>>();

const get = (a: string) => states.get(a) ?? INITIAL;
function set(a: string, patch: Partial<UbiState>) {
  states.set(a, { ...get(a), ...patch });
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/**
 * The UBI claim is GoodDollar's own transaction, so our gas sponsorship never
 * covers it: the wallet pays the fee in CELO. GoodDollar's kit tries to top a
 * low wallet up itself, but its first route needs CELO to call the faucet and
 * its fallback often refuses, so email/Google wallets (which hold no CELO) got
 * stuck on "needs a small top-up". Ask our own top-up route first: it has
 * GoodDollar's faucet send the CELO, and pays the tiny cost of asking.
 * Best effort: on any failure the kit's own attempt still runs.
 */
async function topUpForUbi(
  s: ReturnType<typeof makeClaimSDK>,
  publicClient: NonNullable<ReturnType<typeof usePublicClient>>,
  address: `0x${string}`,
) {
  try {
    const { minTopping, toppingAmount } = await s.getFaucetParameters();
    // The same "enough" the kit checks before it claims.
    const need = (toppingAmount * (100n - BigInt(minTopping))) / 100n;
    if ((await publicClient.getBalance({ address })) >= need) return;
    const res = await fetch("/api/gas-topup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, forClaim: true }),
    }).then((r) => r.json()).catch(() => ({}));
    if (!res?.ok) return;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if ((await publicClient.getBalance({ address })) >= need) return;
    }
  } catch { /* the kit's own top-up still gets its turn */ }
}

/**
 * Daily GoodDollar UBI for the connected wallet: whether today's G$ is waiting,
 * how much, and a claim action with its own pending / success / error state.
 */
export function useUbiClaim() {
  const { address } = useAccount();
  const publicClient = usePublicClient();
  const { data: walletClient } = useWalletClient();
  const identityHook = useIdentitySDK("production");
  const queryClient = useQueryClient();
  const key = address?.toLowerCase() ?? "";

  const state = useSyncExternalStore(subscribe, () => (key ? get(key) : INITIAL), () => INITIAL);

  const sdk = useCallback(() => {
    if (!address || !publicClient || !walletClient) return null;
    const identitySDK = identityHook ?? makeIdentitySDK(publicClient, walletClient);
    return makeClaimSDK({ account: address, publicClient, walletClient, identitySDK });
  }, [address, publicClient, walletClient, identityHook]);

  // Load once per address per page session; every caller shares the result.
  useEffect(() => {
    if (!key || states.has(key) || loading.has(key)) return;
    const s = sdk();
    if (!s) return;
    const p = s.getWalletClaimStatus()
      .then((r) => set(key, { status: r.status, entitlement: r.entitlement ?? null }))
      .catch(() => set(key, { status: "error" }))
      .finally(() => loading.delete(key));
    loading.set(key, p);
  }, [key, sdk]);

  const claim = useCallback(async (): Promise<boolean> => {
    const s = sdk();
    if (!key || !s || get(key).claiming) return false;
    set(key, { claiming: true, error: "" });
    try {
      if (publicClient && address) await topUpForUbi(s, publicClient, address);
      await s.claim();
      set(key, { claiming: false, status: "already_claimed", claimed: get(key).entitlement });
      // Anyone can follow up on a claim (the first-drop nudge listens for this).
      window.dispatchEvent(new CustomEvent("gd:ubi-claimed", { detail: { address: key } }));
      // Balances shown anywhere in the app are wagmi queries: refresh them.
      void queryClient.invalidateQueries();
      return true;
    } catch (e) {
      set(key, { claiming: false, error: friendlyUbiError(e) });
      return false;
    }
  }, [key, sdk, queryClient, publicClient, address]);

  return { ...state, claim };
}
