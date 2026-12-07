# Scripts

Deploy and interaction scripts for the vesting contract, in TypeScript with
`@multiversx/sdk-core` 16. The dApp stays on 15 until `sdk-dapp` accepts 16;
the devnet helpers that import its modules run them on the scripts' 16, and
`src/sdk_core_16.test.ts` proves both build and sign what 15 did.

```sh
cd scripts
pnpm install
pnpm tsx src/deploy.ts          # deploy (or: deploy.ts upgrade)
pnpm tsx src/setup.ts           # issue key collections, key images, test tokens
pnpm tsx src/flow.ts            # milestone 1 acceptance run, checked on chain
pnpm tsx src/gas.ts             # gas and storage measurements
```

- Network: `MVXVEST_NETWORK=devnet` (default), `testnet` or `mainnet`. On mainnet
  the only key that loads is the single-purpose `deployer`, only with
  `MVXVEST_MAINNET_GO=yes` for that run (`src/mainnet.ts`). Every later owner
  action is proposed through the multisig and never signed here: `src/multisig.ts`
  prints the transaction for a board member's wallet.
- The mainnet contract's address is in `src/lib.ts`: `src/multisig.ts` needs no
  state file there. One that names another contract stops the tool.
- Keys: `~/.config/mvxvest/<network>/owner.pem` and `holder.pem`, outside the
  repo (or `MVXVEST_PEM`). Never commit them.
- State (contract address, collections, test tokens, every transaction with
  its gas) is written to `scripts/state/<network>.json`, which is not committed.
- Build the contract first (`sc-meta all build` in `contracts/vesting`): the
  scripts read `output/mvxvest.wasm` and `output/mvxvest.abi.json`.
