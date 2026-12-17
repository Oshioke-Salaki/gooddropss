// Do live GoodDrops transactions carry our attribution tag? Read only.
//   node scripts/check-attribution.mjs               latest transactions on our contract
//   node scripts/check-attribution.mjs 0xHASH ...    these ones
// Uses Celo's own reader (the one Prezenti checks with). "sponsored" means an
// email wallet whose fee we paid: its transaction goes through the EntryPoint.
import { verifyTx } from "@celo/attribution-tags";
import { createPublicClient, http } from "viem";
import { celo } from "viem/chains";

const CODE = "gooddrops"; // ATTRIBUTION_CODE in src/lib/attribution.ts
const GOOD_DROPS = "0x261565422E8ec1340F84d3AdadBF4aD5Fc7D5131";
const ENTRY_POINT = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const client = createPublicClient({ chain: celo, transport: http("https://forno.celo.org") });

let hashes = process.argv.slice(2);
if (!hashes.length) {
  const head = await client.getBlockNumber();
  const logs = await client.getLogs({ address: GOOD_DROPS, fromBlock: head - 3000n, toBlock: head });
  hashes = [...new Set(logs.map((l) => l.transactionHash))].slice(-25);
}
let tagged = 0;
for (const hash of hashes) {
  const [tx, found] = await Promise.all([client.getTransaction({ hash }), verifyTx({ client, hash })]);
  const codes = (Array.isArray(found) ? found : [found]).flatMap((x) => x?.codes ?? []);
  if (codes.includes(CODE)) tagged++;
  console.log(hash, tx.to?.toLowerCase() === ENTRY_POINT.toLowerCase() ? "sponsored" : "direct   ", codes.length ? codes.join(", ") : "no tag");
}
console.log(`${tagged} of ${hashes.length} carry "${CODE}"`);
