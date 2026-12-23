import { concatHex, createTestClient, createWalletClient, http, keccak256, numberToHex, pad, parseAbi, parseEther, type Address, publicActions, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { FLOW_COUNCIL } from "@/lib/flowstate";

// Set people up on the local fork directly, so no test depends on which real
// players happen to hold a dollar or a free vote that day.

const client = () => createTestClient({ chain: celo, mode: "anvil", transport: http() }).extend(publicActions);
type Fork = ReturnType<typeof client>;
const at = (key: Hex, base: Hex) => keccak256(concatHex([pad(key), base]));

/** Find where a contract keeps something by trying its first slots, undoing each miss. */
async function setWhere(test: Fork, address: Address, index: (slot: Hex) => Hex, value: bigint, done: () => Promise<boolean>) {
  for (let slot = 0n; slot < 60n; slot++) {
    const i = index(pad(numberToHex(slot)));
    const old = (await test.getStorageAt({ address, slot: i })) ?? pad("0x00");
    await test.setStorageAt({ address, index: i, value: pad(numberToHex(value)) });
    if (await done()) return;
    await test.setStorageAt({ address, index: i, value: pad(old) });
  }
  throw new Error(`couldn't find the storage slot in ${address}`);
}

/** Give a wallet some of a token. */
export async function giveToken(test: Fork, token: Address, to: Address, amount: bigint) {
  const abi = parseAbi(["function balanceOf(address) view returns (uint256)"]);
  await setWhere(test, token, (s) => at(to, s), amount, async () => (await test.readContract({ address: token, abi, functionName: "balanceOf", args: [to] })) === amount);
}

/** Register a wallet as a Flow State voter with this many free votes. */
export async function giveVotes(test: Fork, rpc: string, voter: Address, votes: bigint) {
  const abi = parseAbi(["function VOTER_MANAGER_ROLE() view returns (bytes32)", "function hasRole(bytes32, address) view returns (bool)", "function addVoter(address, uint96)"]);
  const manager = privateKeyToAccount(generatePrivateKey());
  const role = await test.readContract({ address: FLOW_COUNCIL, abi, functionName: "VOTER_MANAGER_ROLE" });
  await setWhere(test, FLOW_COUNCIL, (s) => at(manager.address, at(role, s)), 1n,
    () => test.readContract({ address: FLOW_COUNCIL, abi, functionName: "hasRole", args: [role, manager.address] }));
  await test.setBalance({ address: manager.address, value: parseEther("10") });
  const w = createWalletClient({ account: manager, chain: celo, transport: http(rpc, { timeout: 90_000 }) });
  const r = await test.waitForTransactionReceipt({ hash: await w.writeContract({ address: FLOW_COUNCIL, abi, functionName: "addVoter", args: [voter, votes] }) });
  if (r.status !== "success") throw new Error("couldn't register the voter");
}
