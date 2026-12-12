import { NextRequest, NextResponse } from "next/server";
import { fetchDropsForAddress } from "@/lib/subgraph";
import { readDropsFromChain } from "@/lib/chainDrops";
import { memo } from "@/lib/serverCache";
import { waitingDrops } from "@/lib/reclaimPrompt";

export const runtime = "nodejs";

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

/**
 * GET /api/drops/expired?address=0x…[&fresh=1]
 *
 * The drops this wallet hid that ran out before anyone found them, which only
 * it can take back. Answers { ids, amounts, totalWei } (amounts in wei, as
 * strings).
 *
 * Asked once per visit by every signed-in player, so it stays cheap: the list
 * comes from the in-memory drop mirror, and the chain is read (one multicall,
 * free public node) only for wallets that have something waiting. That chain
 * read matters: the contract's batch take-back fails as a whole if any one drop
 * in it was already found or taken back, so the list must be the chain's truth.
 */
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.toLowerCase();
  if (!address || !ADDR_RE.test(address)) {
    return NextResponse.json({ error: "valid address required" }, { status: 400 });
  }
  const fresh = req.nextUrl.searchParams.get("fresh") === "1";
  try {
    const out = await memo(`drops:expired:${address}`, 30_000, async () => {
      const now = () => Math.floor(Date.now() / 1000);
      const indexed = waitingDrops(await fetchDropsForAddress(address, { fresh }), address, now());
      if (indexed.ids.length === 0) return { ids: [] as string[], amounts: [] as string[], totalWei: "0" };
      const onChain = waitingDrops(await readDropsFromChain(indexed.ids), address, now());
      return {
        ids: onChain.ids.map(String),
        amounts: onChain.ids.map((id) => String(onChain.amounts.get(id.toString()) ?? 0n)),
        totalWei: onChain.totalWei.toString(),
      };
    }, { fresh });
    return NextResponse.json(out, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[drops/expired]", e);
    return NextResponse.json({ error: "Couldn't load drops" }, { status: 502 });
  }
}
