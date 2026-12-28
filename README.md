# GoodDrops

**Hide small amounts of G$ at real places. Whoever walks there and finds them keeps them.**

[Live app](https://gooddrops.xyz) · [Live stats](https://gooddrops.xyz/stats) · [MIT License](LICENSE)

G$ is the currency of [GoodDollar](https://www.gooddollar.org), a universal basic income project on the Celo network. GoodDrops gives people who receive G$ something to do with it: go outside, find it, hide it for someone else, and spend or withdraw it.

The app is live and used with real money. This repository has the whole of it: the web app, the smart contracts and the indexer.

## How it works

1. **Hide.** Pick a spot on the map, an amount and a clue. The G$ is held by the contract until someone finds it.
2. **Find.** Go to the spot. Within 100 metres, you can claim the drop.
3. **Get paid.** The contract sends the G$ to the first valid claim. Each drop can be claimed only once.
4. **Not found?** After a drop expires, the person who hid it can take the G$ back.

Finding drops needs GoodDollar's free face verification, which aims to give each person one identity. Drops can also be private, so only people with the link can see them.

## What's in this repo

| Folder | What it is |
|---|---|
| [`dapp/`](dapp) | The web app and its API routes: Next.js 15, React 19, TypeScript, wagmi and viem, MapLibre, Upstash Redis |
| [`contracts/`](contracts) | The Solidity contracts for drops and badges, with Hardhat tests |
| [`subgraph/`](subgraph) | The indexer the app reads drops and totals from |
| [`migrate/`](migrate) | A small separate app that helps people move over from an older wallet |

[FEATURES.md](FEATURES.md) explains each feature, why it exists and where its code is.

### Parts you may want to reuse

These are part of the app, not separate packages, so expect to adapt them.

| If you are building | Look at |
|---|---|
| Rewards that need someone to be at a place | [`claimProof.ts`](dapp/src/lib/claimProof.ts), and `claimWithProof` in [`GoodDrops.sol`](contracts/contracts/GoodDrops.sol) |
| An app that pays network fees for its users | [`lib/gasServer`](dapp/src/lib/gasServer) and [`lib/gas`](dapp/src/lib/gas) |
| Something for verified GoodDollar users | [`identityRoot.ts`](dapp/src/lib/identityRoot.ts) |
| Withdrawals from G$ to Nigerian banks | [`goodcash.ts`](dapp/src/lib/goodcash.ts) and [`goodcashServer.ts`](dapp/src/lib/goodcashServer.ts) |
| Badges that can't be transferred | [`GoodDropsBadges.sol`](contracts/contracts/GoodDropsBadges.sol) |

## Run it locally

You need Git and Node.js. We test with Node 22.

```bash
git clone https://github.com/Oshioke-Salaki/gooddropss.git
cd gooddropss/dapp
npm install
npm test
npm run dev
```

The app opens at http://localhost:3000. The tests and the pages work without any keys, but drops, sign-in and saved data need the services below:

```bash
cp .env.example .env.local
```

| To use | Set |
|---|---|
| Drops and totals | `SUBGRAPH_URL` |
| Email sign-in | `NEXT_PUBLIC_MAGIC_KEY` |
| Saved data, such as streaks and reports | `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |

[`.env.example`](dapp/.env.example) explains these and most of the optional settings.

> **The app talks to Celo mainnet by default.** Anything you hide or claim from a local copy uses real G$. Use a wallet with only a little in it.

### Contracts

```bash
cd contracts
npm install
npm test
```

The tests run on a local chain and need no keys.

### Longer tests

- [Money tests](dapp/e2e-chain/README.md) run against a local copy of Celo mainnet. Nothing is sent to the real network.
- [API tests](dapp/e2e-api/README.md) run against a throwaway local database.

## The contract

| | |
|---|---|
| Network | Celo mainnet |
| Address | [`0x261565422E8ec1340F84d3AdadBF4aD5Fc7D5131`](https://celoscan.io/address/0x261565422E8ec1340F84d3AdadBF4aD5Fc7D5131) |
| Token | G$, [`0x62B8B11039FcfE5aB0C56E502b1C372A3d2a9c7A`](https://celoscan.io/address/0x62B8B11039FcfE5aB0C56E502b1C372A3d2a9c7A) |

## What to know before you trust it

- **The contract can be changed.** One owner account can upgrade or pause it. There is no multisig or time delay yet.
- **No outside audit yet.** The contracts have automated tests, but no independent firm has reviewed them.
- **Location checks aren't perfect.** Our server checks the location a phone reports and signs a short-lived proof, which the contract requires. A phone can still lie about where it is. We look for signs of this and pause accounts that cheat.
- **Expired drops stay recoverable during a pause.** Pausing stops new drops and claims, but people can still take back their expired ones.

## Contributing

Bug reports, fixes, tests, translations and documentation are all welcome.

1. For anything bigger than a small fix, [open an issue](https://github.com/Oshioke-Salaki/gooddropss/issues) first so we can agree on the approach.
2. Fork the repo and keep each pull request to one change.
3. Add tests for new logic. In `dapp/`, run `npm test`, `npm run lint` and `npx tsc --noEmit`. For contract changes, run `npm test` in `contracts/`.
4. For anything people will see, add a screenshot at phone size.

Text in the app should be plain enough for someone who has never used crypto.

### Reporting a security problem

Please don't open a public issue. Use **Report a vulnerability** on the repository's [Security page](https://github.com/Oshioke-Salaki/gooddropss/security), and don't test against other people's drops or accounts.

## License

The source code is open source under the [MIT License](LICENSE). The GoodDrops name, logo and artwork are not included: see [ASSETS.md](ASSETS.md).
