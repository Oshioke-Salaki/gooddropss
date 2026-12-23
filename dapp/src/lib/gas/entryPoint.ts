// The two contracts every sponsored action goes through, and how to read them.
// On its own so pages that only need these don't load the signing code.

import { concatHex, parseAbi, type Address, type Hex } from "viem";

export const CELO_CHAIN_ID = 42220;
/** ERC-4337 EntryPoint v0.7. */
export const ENTRY_POINT: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
/** The account contract our players' email wallets already point at (Modular Account 7702). */
export const ACCOUNT_IMPL: Address = "0x77021100bd87b7008e5e1989d0eb38555d0d0000";
/** The code of a wallet upgraded to it (EIP-7702). */
export const DELEGATED_CODE = concatHex(["0xef0100", ACCOUNT_IMPL]).toLowerCase() as Hex;

/** The account's nonce lane: "check the owner's signature, nothing else". */
export const NONCE_KEY = 1n;

const PACKED = "(address sender,uint256 nonce,bytes initCode,bytes callData,bytes32 accountGasLimits,uint256 preVerificationGas,bytes32 gasFees,bytes paymasterAndData,bytes signature)";
export const ENTRY_POINT_ABI = parseAbi([
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  `function handleOps(${PACKED}[] ops, address beneficiary)`,
  "event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)",
  "event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)",
  "error FailedOp(uint256 opIndex, string reason)",
  "error FailedOpWithRevert(uint256 opIndex, string reason, bytes inner)",
]);
