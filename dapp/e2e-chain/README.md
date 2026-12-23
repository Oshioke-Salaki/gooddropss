# Money-path tests (forked Celo mainnet)

`npm run e2e:chain` starts a local `anvil` fork of Celo mainnet, runs
`money.test.ts` against the **deployed** GoodDrops contract using the app's own
ABI (`src/lib/contracts.ts`) and proof signer (`src/lib/claimProof.ts`), then
stops the fork.

Safe by construction:
- Nothing is broadcast to the real chain; the fork lives in memory.
- The fork's `gpsSigner` is replaced with a key generated for the run, so no
  proof produced here is valid on mainnet.
- The dropper is a freshly generated wallet funded on the fork. The hunter is a
  recent, currently face-verified claimer *impersonated on the fork* (anvil
  needs no key for that).

Needs Foundry (`anvil`, default `~/.foundry/bin/anvil`, override with
`ANVIL_BIN`) and `NEXT_PUBLIC_SUBGRAPH_URL` (read from `.env.local`).
Optional: `FORK_PORT` (default 8547), `FORK_UPSTREAM` (default forno).

## Attribution tag, every kind of wallet

`attribution.test.ts` drives the app's real sending code for a browser wallet,
Valora, a wallet that batches, and email wallets (fee paid by us, and by
themselves), plus the server's wallets. It checks each transaction did its job
and that Celo's reader finds our code in it. It needs no env file:

`npx vitest run --config vitest.chain.config.ts e2e-chain/attribution.test.ts`

Takes about 3 minutes. Magic and Alchemy are stood in for: the test signs the
user operation itself and lands it through the real EntryPoint. Only a live
send proves their servers, so run `node scripts/check-attribution.mjs` after a
deploy.

## Our own gas server

`gasServer.test.ts` runs the app's real sending code against the real route and
server: every action we pay for, attacks, and each thing that can break, checking
that one tap never makes two drops or two sends. It needs no env file.

It's long, so run parts side by side, each on its own port:

`FORK_PORT=8551 npx vitest run --config vitest.chain.config.ts e2e-chain/gasServer.test.ts -t "every action we pay for"`

The other parts: `"attacks|many people"` and `"things break"`. Magic's signing is
stood in for, so its real wallets still need a live test.

The storage rules also run on a real Redis:
`GAS_TEST_REDIS_PORT=6399 npx vitest run src/lib/gasServer/store.test.ts`
