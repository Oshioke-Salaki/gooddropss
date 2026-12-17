"use client";
import { useCallback } from "react";
import { useWriteContract } from "wagmi";
import type { Hex } from "viem";
import { ATTRIBUTION_SUFFIX } from "@/lib/attribution";

/**
 * wagmi's writeContractAsync with our attribution tag (lib/attribution). Use this
 * or useSponsoredWrite, never useWriteContract directly.
 */
export function useTaggedWrite() {
  const { writeContractAsync } = useWriteContract();
  return useCallback(
    (params: object) => writeContractAsync({ ...params, dataSuffix: ATTRIBUTION_SUFFIX } as never) as Promise<Hex>,
    [writeContractAsync],
  );
}
