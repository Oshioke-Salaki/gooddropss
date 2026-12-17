import { describe, it, expect, vi } from "vitest";
import { fromDataSuffix, toDataSuffix } from "@celo/attribution-tags";
import { createWalletClient, custom, decodeFunctionData, encodeFunctionData, type Hex } from "viem";
import { celo } from "viem/chains";
import { ATTRIBUTION_CODE, ATTRIBUTION_SUFFIX, tagCalldata, withTag } from "@/lib/attribution";
import { ERC20_ABI, GOOD_DROPS_ABI, GOOD_DROPS_ADDRESS, G_TOKEN_ADDRESS } from "@/lib/contracts";
import { toCall } from "@/lib/sponsor";
import { makeClaimSDK } from "@/lib/goodSdk";

const ME = "0x1111111111111111111111111111111111111111" as const;
const YOU = "0x2222222222222222222222222222222222222222" as const;
const HASH = `0x${"ab".repeat(32)}` as Hex;

describe("the tag", () => {
  it("is byte for byte what Celo's SDK makes for our code", () => {
    expect(ATTRIBUTION_SUFFIX).toBe(toDataSuffix(ATTRIBUTION_CODE));
    expect(fromDataSuffix(ATTRIBUTION_SUFFIX)?.codes).toEqual([ATTRIBUTION_CODE]);
  });

  it("goes after the calldata and leaves the call itself unchanged", () => {
    const data = encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [YOU, 5n] });
    const tagged = tagCalldata(data);
    expect(tagged.startsWith(data)).toBe(true);
    expect(fromDataSuffix(tagged)?.codes).toEqual([ATTRIBUTION_CODE]);
    expect(decodeFunctionData({ abi: ERC20_ABI, data: tagged })).toEqual(decodeFunctionData({ abi: ERC20_ABI, data }));
  });

  it("is never added twice, and never to a plain transfer", () => {
    expect(tagCalldata(tagCalldata("0x12345678"))).toBe(tagCalldata("0x12345678"));
    expect(tagCalldata("0x")).toBe("0x");
  });
});

/** A wallet that records what it was asked to send. */
function recorder() {
  const sent: { to?: string; data?: Hex; value?: Hex }[] = [];
  const client = createWalletClient({
    account: ME, chain: celo,
    transport: custom({
      request: async ({ method, params }: { method: string; params?: unknown }) => {
        if (method === "eth_chainId") return "0xa4ec";
        if (method === "eth_sendTransaction") { sent.push((params as (typeof sent)[number][])[0]); return HASH; }
        throw new Error(`unexpected ${method}`);
      },
    }),
  });
  return { client, sent };
}

describe("withTag", () => {
  it("tags contract calls", async () => {
    const { client, sent } = recorder();
    const hash = await withTag(client).writeContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [YOU, 5n] });
    expect(hash).toBe(HASH);
    expect(sent[0].data).toBe(tagCalldata(encodeFunctionData({ abi: ERC20_ABI, functionName: "transfer", args: [YOU, 5n] })));
  });

  it("leaves a plain CELO transfer bare: an upgraded email wallet refuses CELO with data", async () => {
    const { client, sent } = recorder();
    await withTag(client).sendTransaction({ to: YOU, value: 1n });
    expect(sent[0].data ?? "0x").toBe("0x");
  });

  it("keeps the rest of the client, and passes a refusal straight through", async () => {
    const { client } = recorder();
    const tagged = withTag(client);
    expect(tagged.account).toBe(client.account);
    expect(tagged.chain).toBe(client.chain);
    expect(tagged.signMessage).toBe(client.signMessage);
    const no = withTag({ writeContract: vi.fn().mockRejectedValue(new Error("User rejected the request")) });
    await expect((no.writeContract as (a: object) => Promise<Hex>)({})).rejects.toThrow("User rejected");
  });
});

describe("every way out carries it", () => {
  it("sponsored sends and batches (toCall)", () => {
    const call = toCall({ address: GOOD_DROPS_ADDRESS, abi: GOOD_DROPS_ABI, functionName: "reclaimExpired", args: [7n] });
    expect(fromDataSuffix(call.data)?.codes).toEqual([ATTRIBUTION_CODE]);
    expect(decodeFunctionData({ abi: GOOD_DROPS_ABI, data: call.data }).args).toEqual([7n]);
  });

  it("GoodDollar's claim kit", async () => {
    const { client, sent } = recorder();
    const sdk = makeClaimSDK({ account: ME, publicClient: { chain: celo }, walletClient: client, identitySDK: {} });
    const inner = (sdk as unknown as { walletClient: typeof client }).walletClient;
    await inner.writeContract({ address: G_TOKEN_ADDRESS, abi: ERC20_ABI, functionName: "transfer", args: [YOU, 1n] });
    expect(fromDataSuffix(sent[0].data!)?.codes).toEqual([ATTRIBUTION_CODE]);
  });
});
