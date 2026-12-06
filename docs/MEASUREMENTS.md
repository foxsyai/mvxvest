# Measurements

Gas and storage of the vesting contract. A transaction may carry at most 600M
gas. At the minimum gas price (1,000,000,000 per unit, with smart contract
execution priced at 1%), 100M gas of execution costs about 0.001 EGLD.

## Go VM (mx-scenario-go 5.1.0, its default gas schedule), 2026-10-12

`createBatch` with linear schedules, 10 FOX each, beneficiaries in the same
shard. Measured on the code after the third review.

| Vestings | Cancelable | Gas used |
|---:|---|---:|
| 1 | yes | 10.1M |
| 1 | no | 8.3M |
| 10 | yes | 63.8M |
| 10 | no | 46.0M |
| 25 | yes | 155.7M |
| 25 | no | 110.9M |
| 50 | yes | 314.1M |
| 50 | no | 224.4M |
| 75 | yes | 479.0M |
| 75 | no | 344.3M |
| 100 | yes | over 600M: does not fit |
| 100 | no | 470.8M |

About 6.4M gas per cancelable vesting and 4.7M per non-cancelable one, linear.
Gas turned out not to be the limit on the real chain: see the devnet section
(at most 33 cancelable or 50 non-cancelable vestings per batch).

From the third review (same VM): a claim of 80 keys where one pays costs about
92M.

## Devnet, 2026-10-12 (the authoritative figures)

Contract `erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp`
(shard 0), reproducible build `fd32f4e161653fe2f5c5b673dc8f2786d718a21f4ec25b663c365afcf5a67d32`.
Beneficiaries alternate between shard 0 and shard 1. Every transaction had its
gas limit set to 1.2 times the network's simulation; the fee is what was paid.
Script: `scripts/src/gas.ts`; every hash is in `scripts/state/devnet.json`.

| Operation | Gas used | Fee (xEGLD) |
|---|---:|---:|
| `create`, non-cancelable, linear | 10.5M | 0.00048 |
| `create`, cancelable, linear | 13.5M | 0.00052 |
| `create`, cancelable, 120 tranches | 132.1M | 0.00886 |
| `createBatch` 1 cancelable | 13.6M | 0.00053 |
| `createBatch` 10 cancelable | 87.5M | 0.00316 |
| `createBatch` 25 cancelable | 211.7M | 0.00754 |
| `createBatch` 33 cancelable (the maximum) | 279.2M | 0.00989 |
| `createBatch` 50 non-cancelable (the maximum) | 283.6M | 0.01349 |
| `claim`, 1 key, across shards | 6.3M | 0.00030 |
| `claim`, 10 keys at once, across shards | 72.8M | 0.00144 |
| `cancel`, 1 key | 6.0M | 0.00031 |
| `disableKeyBurnByHolders` (once per collection) | 100M limit | 0.00109 |
| `issueClaimKey` / `issueCancelKey` (once) | 100M limit | 0.05 EGLD issue cost |

- **Storage:** 315 bytes per cancelable vesting with a linear schedule
  (vesting record, indexes by creator and token, nonce mappings).
- **Batch limits:** gas is not the limit. The network allows about 100
  built-in calls (NFT mints and transfers) per transaction: 33 cancelable or
  50 non-cancelable vestings fit, 34 and 51 are refused ("max calls reached:
  too many built-in functions calls"), found by simulation. The contract
  enforces these limits (`getLimits`).
- **Claim or cancel many keys:** about 7M gas per key. The dApp should send at
  most 50 keys per `claim` or `cancel` (each finished key is a burn, so built-in
  calls also add up).
- **Too much gas is charged in full:** a limit far above the gas used is not
  refunded ("too much gas provided for processing"). The first devnet run, with
  fixed limits of 30M, paid for 30M on calls that used 10M. Scripts and the
  dApp set the limit from a simulation.
- **How keys look** (API, `VESTKEY-8f217c-c9`): name `Vesting #201 claim
  key`, tags `mvxvest, vesting` parsed from the attributes
  (`tags:mvxvest,vesting;vesting:201;token:TFOX-d61b09`), creator the
  contract, media PNG and SVG from devnet.mvxvest.io. The API marks that
  storage `isWhitelistedStorage: false`: wallets and the explorer may not show
  images from hosts that are not whitelisted. On mainnet the images stayed on
  mvxvest.io/nft/: the API still lists them and thumbnails the PNG; the
  explorer shows them.
  Checking xPortal and the DeFi Wallet extension is part of milestone 2.

- **A CSV of 120 beneficiaries** (milestone 2, `scripts/src/csv120.ts`): the
  dApp's own code (CSV parser, plan builder, batch splitter, transaction
  builder) made 4 `createBatch` transactions of 30 cancelable vestings, each
  with a 10% cliff and 12 monthly tranches. About 407M gas and 0.033 xEGLD per
  transaction. All 120 vestings (#206 to #325) match what the dApp computed.
  Tranches cost about 0.42M gas each per vesting, so the dApp sizes batches by
  gas as well as by the call limit (at most 8 vestings of 120 tranches).

The first devnet deployment (`58fcdb51…`) was upgraded to `fd32f4e1…`
(batch limits, `disableKeyBurnByHolders`); storage and all 46 existing
vestings were kept.

## Mainnet launch (12 October 2026)

Read from the transactions' results:
- **Gas used** is what the API reports.
- **Needed** is our contract's part, plus what the system contract charged, plus the callback. For the deploy, it is a simulation run afterwards.

| Step | Limit given | Needed | Fee (EGLD) |
|---|---|---|---|
| deploy | 150M (fixed) | 87.9M (simulated) | 0.0804 |
| pauseCreation | 4.6M (simulated x1.2) | 3.85M | 0.0001 |
| issueClaimKey / issueCancelKey | 100M (fixed) | ~5M + 50M (system contract, fixed) + callback, ~60M | 0.0011 each, plus 0.05 issue cost |
| disableKeyBurnByHolders (x2) | 100M (fixed) | ~4M + 50M + callback, ~65M (60M failed on devnet) | 0.0011 each |

The fixed limits were charged in full, about 1.5-1.7x the need: roughly 0.02 EGLD wasted on the deploy and 0.001 on the rest. Since then the scripts follow two rules:

- **Deploys and upgrades** are simulated and given 1.2x.
- **Calls that reach the ESDT system contract** use a measured 75M. The simulation cannot follow them.

## Version 2 on devnet (13 Oct 2026)

- **Upgrade from source:** a perform of 25.5M worked (7.5M for the multisig, 11.0M for the upgrade, 7M kept for the callback). mvxsafe measured 8.50M used by the upgrade itself, for 27,332 bytes. The 106M first budgeted was about ten times the need. That budget held until VM hardening v1 (3 Dec 2026): see [below](#vm-hardening-v1-devnet-5-dec-2026).
- **The largest batches with both fees:**
  - 49 vestings: 292M gas;
  - 32 cancelable vestings: 286M.

  They make 99 and 98 built-in calls, under the network's 100; 50 and 33 would make 101. The contract's limits are therefore 49 and 32.
- **The source deploy** of 27 KB was charged its whole 108.7M limit: 0.082 xEGLD.

## Version 4 (1 Nov 2026)

Go VM, the same harness before and after the fix:

| Case | Version 3's build | Version 4 |
|---|---|---|
| Claim, 1 stamped key | 7,089,713 | 7,179,428 |
| Claim, 1 finished key | 5,490,626 | 5,514,386 |
| Claim, 2 keys of 2 tokens | 10,225,392 | 10,312,617 |
| Claim, 50 stamped keys of 1 token | 150,096,325 | 146,396,325 |
| Cancel, 1 key | 5,476,112 | 5,495,652 |

Devnet: the claim of a real and a frozen token's key used 10,677,637 gas on version 4 (10,576,847 on version 3); the upgrade's perform worked with 26,307,040, until VM hardening v1 (next section).

## VM hardening v1, devnet (5 Dec 2026)

VM hardening v1 went live on mainnet on 3 Dec 2026 (epoch 2313) and on devnet at epoch 7040. Since then a contract that registers an asynchronous call pays 1,000 gas for each byte of the call's data past the first 256 (mx-chain-vm-go v1.5.54, `RegisterLegacyAsyncCall`). The owners' multisig makes every owner action as such a call, so it now pays for an upgrade's code (sixth audit, A6-PRO-01).

An upgrade's call data is `upgradeContract@<the code in hex>@0500`. Version 4's 29,464 bytes give 58,949 bytes of data and 58,693,000 gas. The other owner calls stay under 256 bytes and pay nothing.

Version 4 installed again over itself on devnet, through the 2 of 2 multisig (action #22; [DEPLOY.md](DEPLOY.md#version-4-re-installed-on-devnet-5-dec-2026) lists the transactions):

| Perform | Limit | Result |
|---|---|---|
| The budget of before (7.5M + 11,807,040 + 7M) | 26,307,040 | failed "not enough gas" in the multisig, charged in full; the action kept its signatures |
| The new budget (7.5M + 58,693,000 + 11,807,040 + 7M) | 85,000,040 | done, charged in full |

Of the passing perform:
- the multisig's own part used 64,336,864: 58,693,000 for the data and 5,643,864 for the rest (5,707,458 on 1 Nov);
- the upgrade used 9,141,245 in the contract's shard, the same as on 1 Nov;
- 6,458,200 were held for the callback, which came back with 11,521,931 and used 3,425,018.

The least that works is about 79.9M; the tool's 85.0M is 1.06 times that. The four transactions (propose, sign and the two performs) cost 0.0017 xEGLD.
