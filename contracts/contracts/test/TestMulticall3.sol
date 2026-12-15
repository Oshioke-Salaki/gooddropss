// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Test-only: the aggregate3 entry point of Multicall3, so viem's batched reads
// work on a local Hardhat chain (Celo has the real one). Never deployed to a
// real network.
contract TestMulticall3 {
    struct Call3 { address target; bool allowFailure; bytes callData; }
    struct Result { bool success; bytes returnData; }

    function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory out) {
        out = new Result[](calls.length);
        for (uint256 i = 0; i < calls.length; i++) {
            (bool ok, bytes memory data) = calls[i].target.call(calls[i].callData);
            if (!ok && !calls[i].allowFailure) revert("Multicall3: call failed");
            out[i] = Result(ok, data);
        }
    }
}
