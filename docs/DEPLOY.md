# Deploying

How the contract goes on a network, in order. On devnet and testnet the
scripts in [scripts/](../scripts/) do it with a local key.

**On mainnet** a single-purpose deployer wallet does the one-time deploy and
setup with [scripts/src/mainnet.ts](../scripts/src/mainnet.ts). The script runs
one step per invocation and checks each on chain. It then hands ownership to
the mvxsafe multisig and keeps no power; every later owner action is a
multisig proposal. Nothing on mainnet runs before Sebastian says so. Each
step is shown to him first. Without `MVXVEST_MAINNET_GO=yes` a step only says
what it would do.

```sh
export MVXVEST_NETWORK=mainnet
pnpm tsx src/mainnet.ts status                                  # read only
MVXVEST_MAINNET_GO=yes pnpm tsx src/mainnet.ts deploy           # then pause, collections, noburn,
                                                                # display
MVXVEST_MAINNET_GO=yes MVXVEST_MULTISIG=erd1... MVXVEST_MULTISIG_CONFIRM=<last 6> \
  pnpm tsx src/mainnet.ts handover                              # then sweep; the multisig votes
                                                                # the fees and unpause
```

The key is in `~/.config/mvxvest/mainnet/deployer.pem` (mode 600, never in the
repo). Its only job ends with the sweep. Until the hand-over that one key owns
an upgradeable contract, so the contract stays paused until the multisig owns
it: no vesting is ever created under a single key.

Whether the contract is deployed is read from the chain, at `MAINNET_CONTRACT`
in `scripts/src/lib.ts`: the one place where the owner tools take the mainnet
contract from. A copy of mvxvest empties it before its own deploy and then
sets it to its own address ([README](../README.md#running-your-own-copy)). The
state file git ignores only records transactions; a dry run writes nothing.

## 1. Build

```sh
rm -rf /tmp/multiversx_sc_meta_builder
sc-meta reproducible-build build --docker-image multiversx/sdk-rust-contract-builder@sha256:879be3d1a7f7f51ac5ff807b15f1d75498d86ed25f54c61650fd616e80bae963 \
  --project . --contract mvxvest --no-docker-interactive --no-docker-tty --overwrite
cat output-docker/mvxvest/mvxvest.codehash.txt
rm -rf /tmp/multiversx_sc_meta_builder
```

The image is v12.0.0, named by its digest: a tag can be moved and a moved tag would give every signer the same other bytes. Deploy only `output-docker/mvxvest/mvxvest.wasm`. Record the code hash.

The build keeps the crates it downloads and compiles in `/tmp/multiversx_sc_meta_builder`, a folder every project built with the same tool on the machine shares and nothing empties. A build of any other contract (a fork sent for an opinion, a look-alike) runs its own build script there and can change those files. The same command then prints another code hash for this repository without a warning. So the folder is removed before the build, which then starts from nothing, as well as after it, which leaves nothing behind (sixth audit, A6-PRO-03). CI builds on a fresh runner and prints the hash in its step "Reproducible build matches a known mainnet code hash": compare yours with it, never with another signer's message.

## 2. Deploy, then pause creation

Deploy with code metadata **upgradeable, readable, not payable, not payable
by smart contracts** (`scripts/src/deploy.ts` on devnet, `scripts/src/mainnet.ts`
on mainnet). On mainnet a single-purpose deployer wallet deploys and sets the
contract up, then hands ownership to the multisig and is swept (DECISIONS #9,
MAINNET.md). The deploy's gas is simulated: a deploy is charged its whole limit.
Check on the explorer or API that the
account's code hash is the one recorded and that `isPayable` and
`isPayableBySmartContract` are false.

Call `pauseCreation` right away: nobody should create a vesting before the
collections are fully set up (step 4).

## 3. Issue the key collections

`issueClaimKey("MvxVestClaimKey", "VESTKEY")` and
`issueCancelKey("MvxVestCancelKey", "VESTCANCEL")`, each paying 0.05 EGLD,
with 75M gas (an asynchronous call to the metachain, which charges a fixed 50M;
the mainnet launch used 100M and was charged all of it). Check that
`getClaimKeyCollection` and `getCancelKeyCollection` return the new ids and
that the contract holds `ESDTRoleNFTCreate` and `ESDTRoleNFTBurn` on both.

## 4. Stop holders from burning keys

`disableKeyBurnByHolders(Claim)` and `disableKeyBurnByHolders(Cancel)`, each
with **75M gas** (60M fails: the system contract charges 50M and then notifies
every shard). Each transaction must show the system contract's
`ESDTUnSetBurnRoleForAll` event for the collection; the API's collection roles
can lag behind, so do not rely on them. Calling it twice fails harmlessly.

## 5. Key images

The images live in `dapp/public/nft/` and are served from
https://mvxvest.io/nft/, without a password and cached for a day
(`scripts/server/nginx-mvxvest.io.conf`). The API marks that storage as not
whitelisted, but it still lists the images and makes thumbnails of the PNG; the
explorer shows them. Call `setKeyDisplay(Claim, metadata, png, svg)` and the
same for `Cancel`, PNG first. A new image gets a new file name (as
`claim-key-2.png` did), because wallets cache by URL.

## 6. Hand over, then open

Hand the contract to the multisig while creation is still paused
(`mainnet.ts handover`): until then the deployer's one key can replace the code.
The tool refuses a multisig that is upgradeable and not its own owner, because
whoever owns it can replace its code whatever its board thinks. Then the
multisig votes `setFee` (at most 1 EGLD) and `setTokenFee` (at most 200 basis
points, 2%); then it opens creation by a vote: `multisig.ts propose unpause`. Run
the acceptance flow with small amounts before announcing anything.

The launch of 12 Oct 2026 opened creation before the hand-over, on the same
day; the tool refused the other order then.

## Owner actions through the multisig (rehearsed on devnet, 13 Oct 2026)

On mainnet the owner is the legacy mx-contracts-rs multisig `erd1…ul78u3` (2 of 3). Its code is byte-identical to `mvxsafe/app/public/contracts/multisig.wasm` (hash `f5658529…`). Since 14 Oct 2026 mvxsafe.io proposes contract calls and upgrades too; its card decodes them for the signers. [scripts/src/multisig.ts](../scripts/src/multisig.ts) builds the same owner actions from a terminal; a board member sends what it prints from their wallet: to the multisig, 0 EGLD, with the printed data and gas.

Every action is three transactions from board members:
1. `propose`, which also counts as the proposer's signature;
2. `sign` by a second member;
3. `perform` by any member. The second signer sends the perform at once, in the same session, with the gas the tool prints: an approved action that waits can be used up by one member alone, with a perform of too little gas ([what to do then](#incident-runbook)).

```sh
export MVXVEST_NETWORK=mainnet MVXVEST_MULTISIG=erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3
MVXVEST_FROM=<board member> pnpm tsx src/multisig.ts propose pause   # or unpause, fee <egld>, claimfees,
                                                                      # display <Claim|Cancel> <png> <svg>,
                                                                      # recover-bounced <id> <kind> <to>,
                                                                      # recover-surplus <token> <to> <amount> [again] [unread]
MVXVEST_FROM=<board member> pnpm tsx src/multisig.ts propose-upgrade <source erd1>
pnpm tsx src/multisig.ts status            # owner, board, quorum, every pending action and its signatures
MVXVEST_FROM=<another member> pnpm tsx src/multisig.ts sign <id>
MVXVEST_FROM=<any member> pnpm tsx src/multisig.ts perform <id>
MVXVEST_FROM=<a member who signed> pnpm tsx src/multisig.ts unsign <id>   # take a signature back
MVXVEST_FROM=<any member> pnpm tsx src/multisig.ts discard <id>           # once no signature is left
```

**A proposal never lapses.** It keeps its proposer's signature until it is carried out or discarded, so with 2 of 3 one more signer carries it out at any later time, also after the second signer declined it. Any proposal that will not be carried out is therefore withdrawn at once: each member who signed it runs `unsign <id>`, then any member runs `discard <id>`. The multisig refuses to discard an action that still carries a valid signature; `discard` says so before anything is sent. `status` lists every pending action, however old. When a read fails it stops and says that the list is not complete: run it again before you conclude that nothing is pending.

On mainnet the contract's address is in `scripts/src/lib.ts`: no state file is needed for this. One that names another contract stops the tool. A local file must not decide what "the vesting contract" means for a signer. The tool reads the contract's owner from the chain and refuses to propose, sign or perform through any other multisig, naming the owner; `status` prints the owner as read.

`sign` and `perform` read the chain and refuse what the contract would refuse, because a perform that fails in the contract's shard uses the action up: a recipient that is the zero address or the contract, a token that is not an identifier, a key the contract does not hold, an amount above the surplus or a surplus of 0. A read that fails refuses too.

**A payout that may have been sent already is refused** by `propose`, `sign` and `perform`: the contract does not record which bounced payout a `recoverSurplus` sent on, so a second one for the same transaction is paid out of another holder's. The tool reads the contract's `surplusRecovered` events and the multisig's pending actions and lists every payout of that token. It stops when one of them has the same amount or the same recipient and when either names no amount. It cannot know which bounced transaction an earlier payout answered, so a payout in other parts to another address is only in the list. Two words at the end of the command go on, each for its own case:
- `again`: this is a second payout, which the signer has checked (step 4 of [the incident runbook](#incident-runbook));
- `unread`: the tool could not read the earlier payouts or the pending actions and the signer has read them on the explorer, in MAINNET.md and in mvxsafe.io. Without it `propose` and `perform` refuse; `sign` prints a WARNING.

**Owner actions stay asynchronous calls** (`proposeAsyncCall`, as the tool proposes them) **or upgrades from source.** Since VM hardening v1 (3 Dec 2026) a transfer and execute into another shard pays 1,000 gas for every byte of its call data after the gas it forwards (mx-chain-vm-go v1.5.54, `TransferValueExecuteWithTypedArgs`). The multisig forwards all but 300,000 gas, so such an action with more than about 300 bytes of call data fails whatever its gas. The tool refuses that kind of action.

What the devnet rehearsal established. The devnet contract is owned by a 2-of-2 multisig with the same code, in another shard, like mainnet; see [scripts/src/devnet-multisig.ts](../scripts/src/devnet-multisig.ts).

| Action | Result | Gas of `perform` |
|---|---|---|
| pause | creation paused | 26M used (5.9M multisig, 3.78M the call, the rest held for the callback) |
| unpause, 14M | **failed, "not enough gas"; the action was used up** and had to be proposed again | 14M |
| unpause, 17.1M | done | 7.5M + 4.6M + 5M |
| setKeyDisplay | done | 7.5M + 6.1M + 5M |
| upgrade from source | done: same code hash, still upgradeable, readable, not payable; 459 vestings intact | 7.5M + 106M + 5M (about 5 times too much: see below) |

mvxsafe's own devnet rehearsal measured further on 13 Oct 2026 (its docs list the transactions):
- **An upgrade from source** used 8,264,045 gas in the contract's shard for the 26,540-byte release (about 300 gas a byte). Performs of 23.3M and 25.3M worked then, before VM hardening v1.
- **The callback** came back with 6,458,200 gas; a perform with 5M for it ran out.

**Since VM hardening v1** (mainnet epoch 2313, 3 Dec 2026; devnet epoch 7040) the multisig also pays 1,000 gas for each byte of its call's data past the first 256, before the call leaves its shard (sixth audit, A6-PRO-01). An upgrade's data is `upgradeContract@<the code in hex>@0500`: 16 + 2 × the code's bytes + 5. For version 4's 29,464 bytes that is 58,949 bytes and 58,693,000 gas, more than twice the whole budget of before. The owner calls' data stays under 256 bytes and pays nothing. Rehearsed on devnet on 5 Dec 2026: see [Version 4 re-installed on devnet](#version-4-re-installed-on-devnet-5-dec-2026).

`scripts/src/multisig.ts` budgets a perform as 7.5M for the multisig's own part, plus 1,000 × (the call's data bytes − 256) for that data, plus the call's need (for an upgrade (300 × the source's bytes + 1M) × 1.2), plus 7M for the callback. For version 4's upgrade: 7,500,000 + 58,693,000 + 11,807,040 + 7,000,000 = 85,000,040.

Rules that follow from it:
- **Where a `perform` fails decides what is left.** One that fails in the multisig's shard, for example "not enough gas" before its call leaves, is undone whole: the action keeps its signatures and can be performed again with more gas. One that fails in the contract's shard (the call runs out of gas there or the contract refuses it) uses the action up: it must be proposed and signed again. The tool's gas budget has four parts: the multisig's own share, the call's data, the call's measured need times 1.2 and **7M for the callback**.
- **The network cannot simulate `performAction`** when its call goes to another shard ("no async context found"). That is why `perform` uses the measured budget instead of a simulation. `propose` and `sign` are simulated (×1.2, plus 50,000 for a guarded wallet).
- **An upgrade needs a source**: the new reproducible build, deployed in the **multisig's shard** (shard 1 on mainnet), because `performAction` reads the code there. Check that the source's code hash on chain equals the build's before proposing (`stage` does this on devnet). Then `proposeSCUpgradeFromSource@<contract>@@<source>@0500`. The metadata must be `0500` (upgradeable, readable, not payable): anything else changes the contract for good.
- **Deploys are charged their whole gas limit** (devnet multisig 96M of 96M, source 105.5M of 105.5M, mainnet 150M of 150M). Simulate them and keep the margin small.

## Version 2 rehearsed on devnet (13 Oct 2026)

The upgrade of [CONTRACT_SPEC.md](CONTRACT_SPEC.md) version 2 (branch `upgrade-v2` at 505f424) was rehearsed end to end on devnet, twice, with two independent toolchains.

**The build:** reproducible, `multiversx/sdk-rust-contract-builder:v12.0.0`, 27,332 bytes, code hash `a7acbf22b8fdd8f1e624dfd1354aacae4ccb20c0ef5974e1946704359bab718a`.

**mvxvest's own devnet contract, through its 2-of-2 multisig, with `scripts/src/multisig.ts`:**

| Step | Transaction | Gas |
|---|---|---|
| Source deployed in shard 1 (not upgradeable), hash checked | `ea69573ad4e5b147fbda42f88317a8b582f6d26180b1c056ce1853f4ca88db42` | 108.7M, charged in full |
| Propose the upgrade | `7418cab23536ac287dbb500cfa851add4e978d1ce4784fb673ad75dbc846d330` | 6.2M |
| Perform it | `3ab0d78d2f57e864122709f925676cb39893013b0d653f3b9fcb2cc26369d163` | 25.5M (7.5M + 11.0M + 7M) |
| `setTokenFee` 100 (1%), then `setFee` 0.1, later 0.01 | three votes | 19.1M per perform |
| `createBatch` of 49, both fees | `9163c695ff999e0a0e00d6a7cca3dbb2b6db2ca0e8af35d7766d0af4c808b973` | 292M |
| `createBatch` of 32 cancelable, both fees | `fa970c78e784f95796a0f0e71cb99884bde0ec508c3c0d9f48213fb09e83e504` | 286M |

After the upgrade:
- the code hash is the build's;
- the contract is still upgradeable, readable and not payable, with the same owner;
- every total, the vesting count and every surplus are unchanged;
- the largest batches fit the network's 100 built-in calls;
- each 1% reached the multisig;
- the EGLD fees were booked;
- new claim keys say `cancelable:0` or `cancelable:1`.

`scripts/src/v2-batches.ts` repeats the batch check.

**mvxsafe's own builders and gas, against its devnet copy `erd1…l9dzg` (2-of-3 safe):**
- the same source, upgrade performed with 25.6M; the upgrade used 8.50M;
- then `setTokenFee@64` voted and carried out.

**From a wallet with a guardian (14 Oct 2026, mvxsafe):** wallet `erd1wdqwnz…7fspw` (shard 1), with a guardian, ran the whole path on the same copy, every transaction co-signed by the guardian:
- deploy a source;
- propose and perform `pauseCreation`;
- sign and perform `unpauseCreation`;
- propose and perform the version 2 upgrade (25.65M);
- propose, unsign and discard a `setFee`.

Every simulation was accepted with the guardian applied first. Two of the three mainnet signers have guardians.

The simulation of a guarded transaction already counts the guardian's 50,000 gas. The site and `scripts/src/multisig.ts` add another 50,000 after it, which is redundant but a harmless margin.

mvxsafe's docs/upgrade-and-calls.md lists those transactions.

## Version 2 on mainnet: the runbook

Every step is a mainnet action and needs Sebastian's go. Done so far: the first harmless owner vote, `setFee 0`, on 14 Oct 2026 (MAINNET.md). It proved the guarded signers and mainnet's gas for a call.

Before step 3, mvxsafe.io must run the card fixed in mvxsafe PR #3 (merge and deploy need Sebastian's go):
- built-in calls such as `upgradeContract` or `ChangeOwnerAddress` are shown in red and refused;
- an upgrade of the safe itself is red.

**The release.** Its code hash comes from the reproducible build of the merged commit: `sc-meta reproducible-build build --docker-image multiversx/sdk-rust-contract-builder@sha256:879be3d1a7f7f51ac5ff807b15f1d75498d86ed25f54c61650fd616e80bae963`. CI's "Reproducible build matches a known mainnet code hash" job prints it too. A plain `sc-meta all build` gives another hash: never use that one.

- Version 2 as audited: `a7acbf22b8fdd8f1e624dfd1354aacae4ccb20c0ef5974e1946704359bab718a`, 27,332 bytes.
- If the contract changes, this changes and the devnet rehearsal is repeated first.

1. **Merge and deploy the site.** Merge `upgrade-v2` into `main`. Add the release hash to `contractCodeHashes` in `dapp/src/config/config.mainnet.ts`, next to version 1's. CI must be green. Then `./deploy.sh mainnet`. The site works with both versions: no token fee on version 1, the fee shown and paid on version 2.
2. **Deploy the source.** Use erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx (shard 1, Sebastian's choice), with mvxsafe.io's "Deploy a source" and the release's `.wasm` (`output-docker/mvxvest/mvxvest.wasm`). The source must be:
   - not upgradeable, so nobody can change its code before the perform;
   - deployed without arguments;
   - in shard 1, the multisig's shard; any other shard makes the perform fail and uses the action up.

   Then read the source's code hash back from the chain: it must equal the release hash.
3. **Propose the upgrade:** `proposeSCUpgradeFromSource`, in mvxsafe.io. With `scripts/src/multisig.ts`, set `MVXVEST_EXPECT_HASH=<release hash>`: the tool refuses a source whose hash differs, that is upgradeable or that is in another shard.
4. **Each signer checks, then signs.** In mvxsafe.io's card, with the release hash pasted into "expected code hash", check:
   - the target is the vesting contract `erd1…gmllsu`;
   - the source hash matches the pasted release hash (green);
   - the metadata stays 0500 (upgradeable, readable, not payable);
   - the source is not upgradeable and is in shard 1.

   An upgrade only ever comes as an `SCUpgradeFromSource` action. A plain call to `upgradeContract` or `ChangeOwnerAddress` is refused. `multisig.ts sign` and `perform` decode the action, say it in words and refuse anything else.
5. **Perform.** Version 2's upgrade used 118.5M, the mainnet floor until an upgrade had been measured there. It measured the same as devnet, so later upgrades got the measured budget (about 25M for this size until VM hardening v1 of 3 Dec 2026). If the perform fails in the contract's shard, the action is used up: propose and sign it again.
6. **Verify on chain:**
   - the contract's code hash is the release hash;
   - the metadata is 0500 and the owner is still the multisig;
   - `getLimits` answers 49/32 and `getTokenFee` answers 0;
   - `getVesting(1)` and `getVesting(2)` are unchanged;
   - `getTokenTotals` and `getSurplus` are unchanged for FOXSY and EGLD (surplus 0).

   Record the transactions in MAINNET.md and the version in CHANGELOG.md.
7. **Vote the fees:** `setTokenFee 10` (0.1%; the card reads "setTokenFee(10)"), then `setFee 0.1` EGLD. Each is propose, sign, perform at about 19M. Then check that `getTokenFee` answers 10 and `getFee` answers 10^17.
8. **Afterwards:** remove version 1's hash from `contractCodeHashes` and deploy the site again.

**Operations after version 2:**
- The token fee is sent to the owner in the same transaction as each creation.
- If a token cannot reach the multisig (its issuer froze the multisig for it or the token has a transfer role), the fee comes back to the vesting contract as surplus. The `tokenFeePaid` event says only that it was sent. Check `getSurplus` for fee tokens now and then. Return such a surplus with `recoverSurplus(token, to, amount)`.
- Any new owner must stay payable by smart contracts. Otherwise every fee bounces; in the owner's own shard every fee-paying creation fails.

## Version 3 on mainnet: the runbook

Carried out on 22 Oct 2026, every step (MAINNET.md, "Version 3"). Every step on mainnet needs Sebastian's go. Every signing step works from a phone: mvxsafe.io in the phone's browser, signed with xPortal. The rehearsal on devnet came first (below).

**The release:** the reproducible build of the merged commit, 29,327 bytes, code hash `65c689b9d0cefdc5e39e2d1f4e7110e0c3da787a8a56dbf163a3d59ce6e6101d` (CHANGELOG.md). Each signer can rebuild it with the command in [Build](#1-build) or take it from CI's "Reproducible build" job of the merged commit; never from a message alone. A plain `sc-meta all build` gives another hash.

1. **Merge and deploy the site.** Both configs list version 3's hash next to version 2's; CI's reproducible build must print the release hash. Then `./deploy.sh mainnet`. The site works with both versions: before the upgrade it reads no `isKeyStamping` and says what it said for version 2.
2. **Deploy the source** with mvxsafe.io's "Deploy a source" from a shard 1 wallet (erd1u05m…gw5esx, as for version 2): the release's `mvxvest.wasm`, not upgradeable, no arguments. Read back `/accounts/<source>?fields=codeHash,shard,isUpgradeable`: the release hash, shard 1, not upgradeable. A deploy is charged its whole gas limit: simulate it.
3. **Propose the upgrade** in mvxsafe.io (`proposeSCUpgradeFromSource@<contract>@@<source>@0500`). From a terminal the same is `MVXVEST_EXPECT_HASH=<release> pnpm tsx src/multisig.ts propose-upgrade <source>`.
4. **Each signer checks, then signs:** the target is `erd1…gmllsu`, the metadata stays 0500, the source's hash is green against the pasted release hash, the source is not upgradeable and is in shard 1. Each signer derives the release hash alone, on their own build or from CI's printed hash on the tagged commit, never from the other signer's message.
5. **Perform** with the measured budget: 7.5M for the multisig, about 11.8M for the upgrade of 29,327 bytes and 7M for the callback, about 26M in all (version 2 used 8.50M for its upgrade). A perform that fails in the contract's shard uses the action up. That budget held until VM hardening v1 of 3 Dec 2026; since then an upgrade's perform also pays for its call data, about 85M for this size (see [Owner actions](#owner-actions-through-the-multisig-rehearsed-on-devnet-13-oct-2026)).
6. **Verify on chain:** the code hash is the release's; the owner is still the multisig, the contract upgradeable, readable and not payable; `getLimits` 49/32, `getTokenFee` 10, `getFee` 10^17, `isCreationPaused` false; `getVesting(1)` and `getVesting(2)` unchanged; `getTokenTotals` and `getSurplus` unchanged for FOXSY-5d5f3e and EGLD, `getDeficit` 0 for both; `isKeyStamping` true; `getClaimKeyStatus(1)` equals `getVesting(1)`. Record the transactions in MAINNET.md and the date in CHANGELOG.md.
7. **The first stamp on mainnet.** Mainnet's one live claim key (vesting #1) is fully vested, so its next claim pays the rest and burns it: no stamp. Create a small vesting of a few minutes for a wallet in another shard than the contract's (shard 0), claim it once before the end and read `/nfts/VESTKEY-f56bea-<nonce>` and the holder's own copy (`/accounts/<holder>/nfts?identifiers=...`): the name ends `, <p>% claimed`, the attributes `;claimed:<units>`, the URIs are the two mvxvest.io images, the creator is the contract. If that claim fails on the stamp, vote `setKeyStamping` off (`pnpm tsx src/multisig.ts propose stamping off`, about 19M to perform, like a fee vote): claims then work as in version 2 while the cause is found.
8. **Afterwards:** remove version 2's hash from both configs and deploy the sites again; README and CONTRACT_SPEC say version 3 is live.

## Version 3 rehearsed on devnet (21 Oct 2026)

The upgrade to version 3 (branch `v3`, the release above: 29,327 bytes, `65c689b9…6101d`) went end to end through mvxvest's devnet contract and its 2-of-2 multisig, with `scripts/src/multisig.ts` and `scripts/src/v3-rehearsal.ts`:

| Step | Transaction | Gas |
|---|---|---|
| Source deployed in shard 1 (not upgradeable), hash checked from the chain | `026fe80b4b5caabc05f3c8809d8c48b38a4249b28dc721e7534965b26e87c42a` | 116.6M, charged in full |
| Propose the upgrade (action #13) | `7a374c9f4feb802a449124300c614945ac5cec8cb00f58796769ffe2a9719187` | 5.2M |
| Sign | `dc9e68d23e4c2dab6a5bf72bc03005ae482b74beb9c5227caa0dd5b64c456794` | 4.2M |
| Perform | `bb2eed378633434bc6a8312f064c698a222482432b3498086e0f7391cf1940ae` | 26.26M (7.5M + 11.76M + 7M) |
| Claim #539, same shard as the contract: a key minted by version 2, now `Vesting #539 claim key, cancelable, 26% claimed` | `983db234b8927151df3d566280d8f0d15be9b87f58ddcc6cafb5d23c693b455b` | 8.57M |
| Claim #540 from shard 1: the holder's own copy shows the stamp | `3cb32592c3aff55aa95fe3355eb70da5ccf256ae214cde59bd563710fab38d63` | 8.42M |
| `setKeyStamping` off (action #14), perform | `35820db4ec01c5bf146404c19f7ea731260ae386847802d3d2f0a5001bdb82f0` | 19.1M |
| Claim #539 with the stamp off: paid, key unchanged | `51405298b5b2247fd1ba179014825ade064f816b9ed28c2e425590c50f0def4b` | 6.73M |
| `setKeyStamping` on (action #15), perform | `e5b4c0a608785e05ac48fd6d22e18fb3f7b2f828bee4de4552c47ddf5269d686` | 19.1M |
| Claim #539 again: stamped again (`claimed` moved) | `726b5d9376399fc80edd8414ee72df2a1740eb78180e644a7b6a1974bc5e601a` | 8.11M |

After the upgrade:
- the code hash is the release's; owner, upgradeable, readable and not payable unchanged;
- fees, token fee, limits, pause, accrued fees, the vesting count, the totals and the surplus of TFOX and EGLD byte for byte as before; every vesting view the same but for the time it was read;
- `isKeyStamping` answered true, false after the vote, true again; `getDeficit` 0;
- a stamp keeps the key's URIs (the two devnet.mvxvest.io images), creator (the contract) and owner;
- one stamped key costs about 1.8M gas more than an unstamped claim (8.6M against 6.7M).

## Version 4 on mainnet: the runbook

Carried out on 1 Nov 2026 (MAINNET.md, "Version 4"). Every step on mainnet needs Sebastian's go and the vote is the owners'. Every signing step works from a phone: mvxsafe.io in the phone's browser, signed with xPortal. Same steps as [version 3's](#version-3-on-mainnet-the-runbook), with these facts:

**The release:** the reproducible build of commit a281583, 29,464 bytes, code hash `0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246` (CHANGELOG.md). Each signer derives it alone, with the command in [Build](#1-build) or from CI's "Reproducible build" step, never from another signer's message.

1. **The site comes first.** Mainnet's config lists both hashes, so `./deploy.sh mainnet` passes before the vote and the site shows no banner after it. The site's bounce handling works on both versions.
2. **Deploy the source** from a shard 1 wallet: the release's `mvxvest.wasm`, not upgradeable, no arguments. About 117M gas, charged in full, about 0.09 EGLD.
3. **Propose, check, sign, perform** as for version 3: target `erd1…gmllsu`, metadata 0500, source hash green, source not upgradeable, shard 1. Perform budget about 26.3M, enough on 1 Nov 2026. Since VM hardening v1 (3 Dec 2026) the same upgrade needs 85,000,040: see [Version 4 re-installed on devnet](#version-4-re-installed-on-devnet-5-dec-2026).
4. **Verify on chain:** the code hash is the release's; the owner is still the multisig, the contract upgradeable, readable and not payable; `getLimits` 49/32, `getTokenFee` 10, `getFee` 10^17, `isCreationPaused` false, `isKeyStamping` true; `getVesting` 1 to 3 unchanged; `getSurplus` and `getDeficit` 0 for each token held.
5. **A first claim:** claim a small vesting from a wallet in another shard than the contract's. Read that the payout and the key came in separate transfers.
6. **Afterwards:** remove version 3's hash from mainnet's config and deploy the site again; README, CONTRACT_SPEC, CHANGELOG and MAINNET say version 4 is live.

## Version 4 rehearsed on devnet (1 Nov 2026)

The upgrade to version 4 went end to end through mvxvest's devnet contract and its 2 of 2 multisig, with `scripts/src/multisig.ts` and `scripts/src/audit5-bounce-rehearsal.ts`. The attack on version 3 and on version 4 is in the [fifth audit's report](reviews/2026-11-01-fable-audit-5.md).

| Step | Transaction | Gas |
|---|---|---|
| Source deployed in shard 1 (not upgradeable), hash checked from the chain | `bb0b0a3b8d112e0d2647bb197e750c5f559bbafb7ab6dc21770e9aea3aaa6e4f` | 117.12M, charged in full |
| Propose the upgrade (action #18) | `a1ca141e346834d19699f60aaa1ad392fa1fd79771b0628065b771ce75140401` | 5.21M |
| Sign | `564db2fb51b30ab5f7628780a4d0adf433dd82599437752f28fa9410a842f10a` | 4.14M |
| Perform | `a48e9a4b03192d41157e46f93a70657c474a1658a7c91235e9a1505ba6829022` | 26.31M (7.5M + 11.81M + 7M) |

The same run also returned a bounced key and a surplus through the multisig (actions #16 and #17, 24.5M each) and collected the accrued fees (action #19, 20.5M).

## Version 4 re-installed on devnet (5 Dec 2026)

VM hardening v1 went live on mainnet on 3 Dec 2026 (epoch 2313) and on devnet at epoch 7040. Since then the multisig pays for the data of the call it makes, so an upgrade's perform needs about 85M gas, not the 26.3M of 1 Nov (sixth audit, A6-PRO-01). This was rehearsed through mvxvest's devnet contract and its 2 of 2 multisig by installing the same version 4 code again, from the source of 1 Nov (`erd1qqqqqqqqqqqqqpgqcfhcd6tf2wcvnmqawl8y5yvacn4hk0j6erks8cu833`, 29,464 bytes, code hash `0e9ebff7…04246`, not upgradeable, shard 1). Nothing changed: only the gas was measured. As on 1 Nov the devnet "owner" key proposed and the "holder" key signed and performed, with `MVXVEST_EXPECT_HASH` set to the release hash.

| Step | Transaction | Gas |
|---|---|---|
| Propose the upgrade (action #22) | `99813445af93f5f1caae324951c4ed3f8b33b0edff0d5077d648b1342a2c1289` | 5,211,843 of 6,254,212 |
| Sign | `f4d103ef239bdb92dfd9cd30186bef475d2d63471a2e62bfa81a64a412561cbd` | 4,142,089 of 4,970,508 |
| Perform with the old budget (the tool as audited, at ea6ca29) | `32ae70b67e3fb0a27e9e349b44c81f3008f30578d4c85e997f559cdad4eee017` | **failed "not enough gas" in the multisig**: 26,307,040 of 26,307,040. Action #22 kept both signatures |
| Perform with the fixed tool | `99db1c8f38325c19857cd518ab8073aefb80a7c8785907d344bd7670eae73048` | done: 85,000,040 (7.5M + 58.693M for the data + 11.81M + 7M), charged in full as on 1 Nov |

What the second perform measured:
- the multisig's own part used 64,336,864 gas: 58,693,000 for the 58,949 bytes of call data and 5,643,864 for the rest (5,707,458 on 1 Nov);
- it sent the upgrade to the contract's shard with 20,663,176 gas, 6,458,200 of them held for the callback;
- the upgrade used 9,141,245 there, the same as on 1 Nov;
- the callback came back with 11,521,931 gas and used 3,425,018;
- the call reported success to the multisig (`@00`). Unlike on 1 Nov, when new code was installed, the API lists no `SCUpgrade` event for it; the code hash is the same either way.

The least that works is therefore about 79.9M (64.34M + 6.46M + 9.14M); the tool's 85.0M is 1.06 times that. A limit between the multisig's need and that least would pass the multisig and fail in the contract's shard, which uses the action up. After the upgrade the contract's code hash is still `0e9ebff7…04246`; it is upgradeable, readable and not payable; the multisig still owns it. The four transactions cost 0.0017 xEGLD.

## Version 5 rehearsed on devnet (23 Dec 2026)

The upgrade to version 5 went end to end through mvxvest's devnet contract and its 2 of 2 multisig, with `scripts/src/multisig.ts` and `scripts/src/v5-rehearsal.ts`. The source was the reproducible build of the merged commit (d401153). The devnet "owner" key proposed and the "holder" key signed and performed, with `MVXVEST_EXPECT_HASH` set to the release hash. Devnet's validators ran the same node release as mainnet's that day (2.1.11.0), so this was version 5's first run on mainnet's VM.

| Step | Transaction | Gas |
|---|---|---|
| Source deployed in shard 1 (`erd1qqqqqqqqqqqqqpgqtqvgeslcymvl7rzzr0pnlhhx6aefpecgerksj02yzx`, not upgradeable), hash checked from the chain | `a82bcae0f476340e8daee33c3eacf8fe0a1aa86ac60d65fa4621a3b49001e144` | 117,343,615, charged in full: 0.0889 xEGLD |
| Propose the upgrade (action #23) | `8cfc180307765197b18add858e96db926725af9a8a68f6071808cda5d53dcd88` | 5,211,843 of 6,254,212 |
| Sign | `8f6f038f1bece189c416a2e9233a56dd7882eebaf5807411f6c650bd482645df` | 4,074,245 of 4,889,095 |
| Perform | `03aa905391b9a6f42386ff993328b4c67e5f8b8736aecebce8788042438e35bb` | done: 85,134,560 (7.5M + 58.807M for the data + 11.83M + 7M), charged in full |
| `create` with a total of 2^800 units | `5ac48e6cb243d93b8c60ff7fe4ada3fdabf8d7364611ae437a9a8ef32824ffa5` | **refused by the contract**, `total too large for one transfer`: 15M of 15M |
| A first small creation (vesting 765, 25 TFOX) | `5e4a06f4aca591b0f101ab709ef835a5490afde60e5592fa631879c3903507f4` | 12,460,231 of 14,952,278 |
| Its claim, from the other shard | `f1ffa77149c59dcfec9bca58170c935411859dc4c321889fc9c63f44469a0d4d` | 6,740,744 of 9,088,495 |

**The new check.** A test token was issued and minted to more than 2^800 units in one wallet, then the network was asked what `create` answers, before the upgrade and after it:

| Total | Version 4 | Version 5 |
|---|---|---|
| 2^800 - 1 units (100 bytes, the most one transfer pays out) | accepted, 17,597,704 gas | accepted, 17,612,519 gas |
| 2^800 units (101 bytes) | **accepted**, 17,622,104 gas | refused: `total too large for one transfer` |

These four are simulations: no such vesting was created on version 4, where it could never have been paid out. After the upgrade the last one was sent for real (the table above) and the vesting count stayed at 764.

**Nothing else moved.** Every `getVesting` of the 764 vestings, the limits, the fees, the switches, `getTokenTotals`, `getSurplus` and `getDeficit` of each token held and the contract's balances were read before and after. The code hash is the only stored difference. `vested` and `claimable` move with the clock, so they were worked out again from each schedule, for each vesting: all equal. The longest total held is 10 bytes. The contract is still upgradeable, readable and not payable; the multisig still owns it.

What the perform measured:
- the multisig's own part used 64,555,382 gas: 58,807,000 for the 59,063 bytes of call data and 5,748,382 for the rest;
- it sent the upgrade to the contract's shard with 20,579,178 gas, where the upgrade used 9,158,345;
- the callback came back with 11,420,833 gas and used 3,392,472;
- the call reported success to the multisig (`@00`) and the API lists the contract's `SCUpgrade` event with the new code hash.

With the 6.46M held for the callback on 5 Dec, the least that works is about 80.2M; the tool's 85.13M is 1.06 times that.

The source deploy failed at first, before anything was signed: that day devnet's gateway answered an nginx "500 Internal Server Error" to every request of about 11 kB or more, so no contract could be deployed through it until about 18:42 UTC. Nothing was sent or charged. Smaller transactions worked, the multisig's own among them, since an upgrade from a source names the source and carries no code.

## Version 5 on mainnet: the runbook

Carried out on 23 Dec 2026 ([MAINNET.md](MAINNET.md#version-5-23-december-2026)). Version 5 adds one check to `create` and `createBatch` (CHANGELOG.md). Its own audit was done on 23 Dec 2026 ([report](reviews/2026-12-23-fable-audit-v5.md)) and it was [rehearsed on devnet](#version-5-rehearsed-on-devnet-23-dec-2026) the same day. Every step on mainnet needs Sebastian's go and the vote is the owners'. Every signing step works from a phone: mvxsafe.io in the phone's browser, signed with xPortal.

**The release:** the reproducible build of the merged commit, 29,521 bytes, code hash `4271ff128e5657a4d4065d3add7aebe9386b5cfd95aa44248bca85bcc4bc6a70` (CHANGELOG.md). Each signer derives it alone, with the command in [Build](#1-build) or from CI's "Reproducible build" step, never from another signer's message. If the contract changes after the audit, this changes and the rehearsal is repeated.

1. **The site comes first:** a signed release whose configs list both hashes ([RELEASING.md](RELEASING.md)), so the site shows no banner after the vote. Nothing in the site depends on the new check: the site pays the total and its token fee as one transfer, which the protocol itself refuses above 100 bytes before the contract runs, under version 4 as under version 5. It simulates each creation first, so such a refusal comes back before anything is signed.
2. **Deploy the source** from a shard 1 wallet: the release's `mvxvest.wasm`, not upgradeable, no arguments. A deploy is charged its whole gas limit, so simulate it: version 5's took 117.34M on devnet on 23 Dec 2026 (0.0889 xEGLD), 1.2 times what the simulation said. If the gateway answers an nginx 500, it probably does not take a request of this size (devnet, that same day), but do not assume so: wait a minute and read the wallet's nonce and its transactions (`/accounts/<wallet>?fields=nonce`, `/accounts/<wallet>/transactions?size=3`). If the nonce has not moved and no deploy is listed, nothing went through. Sign the retry with that same nonce: at most one of two transactions with one nonce can be executed, so a second source is never paid for. Read back `/accounts/<source>?fields=codeHash,shard,isUpgradeable`: the release hash, shard 1, not upgradeable.
3. **Propose, check, sign** as for version 4: target `erd1…gmllsu`, metadata 0500, source hash green against the pasted release hash, source not upgradeable, shard 1.
4. **Perform** with at least 85,134,560 gas: 7.5M for the multisig, 58,807,000 for the 59,063 bytes of call data (`upgradeContract@<code in hex>@0500`, since VM hardening v1), 11,827,560 for the upgrade and 7M held for the callback. `scripts/src/multisig.ts` computes it; mvxsafe.io's plan counts the call data too. A perform that fails in the contract's shard uses the action up.
5. **Verify on chain:** the code hash is the release's; the owner is still the multisig, the contract upgradeable, readable and not payable; `getLimits` 49/32, `getTokenFee` 10, `getFee` 10^17, `isCreationPaused` false, `isKeyStamping` true; `getVestingCount` and every `getVesting` unchanged; no `getVesting` total longer than 100 bytes (version 4 could take one until the vote; version 5 does not free it); `getTokenTotals`, `getSurplus` and `getDeficit` unchanged for each token held.
6. **A first creation:** create a small vesting through the site and claim it once. The new check only refuses totals of 2^800 units or more, so nothing else may differ.
7. **Afterwards:** remove version 4's hash from both configs and ship the site again as a signed release; README, CONTRACT_SPEC, CHANGELOG and MAINNET say version 5 is live, DECISIONS #12, BACKLOG and the sixth audit's report (docs/reviews/2026-12-05-fable-audit-6.md) that A6-FND-02 is closed on mainnet.

## Upgrades

`scripts/src/deploy.ts upgrade` on devnet; a multisig proposal on mainnet.

Every page compares the contract's code hash with `contractCodeHashes` in `dapp/src/config/config.<network>.ts` and shows a red banner when it is not listed. Before proposing an upgrade, add the new build's hash there and deploy the site. Once the upgrade is done, remove the old hash and deploy again. The same file names the owner multisig. The site warns when the owner differs, so a change of owner also needs a site deploy.
Same metadata as the deploy (the contract cannot check it in `upgrade`).
Storage layout must stay compatible: never reuse the old storage name
`claimKeyUsed`. Record each version's code hash in the CHANGELOG.

## The site

`dapp/deploy.sh mainnet` or `devnet` ships the tip of origin/main and nothing else. It refuses an older commit (`OLD_COMMIT=1` ships one on purpose, for a rollback), changed files, files git ignores and files hidden from git status. It refuses a high advisory in `pnpm audit`, a development build and a site whose `contractCodeHashes` do not list the hash the network runs. The tests and the build run in the release's sandbox on a fresh clone of the commit, away from your files and the deploy key; on a machine that cannot make one, `UNSANDBOXED=<commit>` (its first 7 characters, as deploy.sh says) builds that commit in your shell, on purpose: a value left in the shell's settings builds nothing. It uploads all files at once, then deletes whatever else is in the web root, also in the `.~tmp~` folders rsync itself leaves alone.

`dapp/deploy.sh mainnet --release <folder>` ships a signed release instead ([RELEASING.md](RELEASING.md)): the same gates, then the signature and every file checked against the release, no install and no build; after the upload the live site is checked against the release. A plain deploy says that it is not a signed release: from then on the check of the site fails until a release covers it ([RELEASING.md](RELEASING.md#incidents)).

After a change to `scripts/server/nginx-mvxvest.io.conf`, back up the server's file, copy it, run `nginx -t` and reload. A release's headers come from this file at its commit, so the server must run that file before the release's live check passes. An SVG can run scripts, so the server opens one as a picture of the site only by its own line: a new SVG in `dapp/public/` needs that line on both hosts first (`scripts/ci/nginx_documents_test.py` says so).

## Incident runbook

Who does what when something goes wrong after the announcement. Sebastian decides each step on mainnet and speaks to holders. Two signers of the multisig are needed for every vote, each checking alone. Every signing step works from a phone: mvxsafe.io in the phone's browser, signed with xPortal.

**What the owner can and cannot do.** Pause stops only new creations. The owner cannot pause claims or cancels. It cannot move locked funds either. So a bug in claims or cancels is not stopped by a pause: only an upgrade changes it.

**A bug is found or reported** (privately, as [SECURITY.md](../SECURITY.md) says):

1. **Reproduce it** with a failing test. Decide whether new creations make it worse.
2. **If they do, pause at once:** `pnpm tsx src/multisig.ts propose pause`, then `sign <id>` by a second signer, then `perform <id>`. mvxsafe.io does the same. It takes a few minutes and `propose unpause` undoes it.
3. **Write the fix** and run the whole suite. Rehearse the upgrade on devnet as [Version 3 on mainnet](#version-3-on-mainnet-the-runbook) was rehearsed if time allows; say so to the signers if it does not.
4. **Build the release** with the [reproducible build](#1-build) of the commit that is merged and tagged. A plain `sc-meta all build` gives another hash.
5. **List both hashes on the site first.** Add the new hash to `contractCodeHashes` in both configs next to the old one and run `./deploy.sh mainnet`: the site must list both before the vote. Otherwise every visitor sees the red banner when the upgrade lands.
6. **Deploy the source** in shard 1, the multisig's shard: not upgradeable, no arguments.
7. **Propose and vote:** `MVXVEST_EXPECT_HASH=<release hash> pnpm tsx src/multisig.ts propose-upgrade <source>`, then `sign <id>`, then `perform <id>` with the same variable set. Two signers, each deriving the release hash alone, on their own build or from CI's printed hash on the tagged commit, never from the other signer's message. Send the perform with the gas the tool prints: since VM hardening v1 it includes 1,000 gas for each byte of the upgrade's call data past the first 256, about 85M for version 4's size ([measured on devnet](#version-4-re-installed-on-devnet-5-dec-2026)). A perform that fails in the multisig, for example "not enough gas" before the call leaves, keeps the action and its signatures: perform it again with the printed gas. One that fails in the contract's shard uses the action up: propose and sign it again.
8. **Verify on chain** as step 6 of [that runbook](#version-3-on-mainnet-the-runbook) says, record it in MAINNET.md and CHANGELOG.md, remove the old hash and deploy the site again.
9. **Tell holders** once the fix is live (at once if they must act): what happened, whether any funds were touched, what was changed, whether they need to do anything and how to check the code hash themselves. Name the release hash and the transactions. Say that nobody will ever ask for a key or a signature. A published advisory on this repository is the record; the site and the project's channels point to it.

If the site itself is at fault and not the contract, the fix is a site deploy. A rollback is `OLD_COMMIT=1 ./deploy.sh mainnet` from the good commit of main. Once the site is released signed, a fix and a rollback are each a new release; otherwise the team says in public why the check fails ([RELEASING.md](RELEASING.md#incidents)).

A rollback can be refused: `OLD_COMMIT=1` skips only the check for the tip of main, so the old commit must still pass today's `pnpm audit` and its config must list the hash the network runs. Never weaken a gate to get past it. Instead revert the bad change in a new commit on main (it keeps today's overrides and hash list) and run `./deploy.sh mainnet` from the tip. Until that is live, tell holders not to sign from the site.

**If someone else wrote the web root** (a stolen deploy key, for example), a clean deploy puts the files right but not what browsers kept meanwhile: a changed script can run from their cache for up to 30 days, a service worker until it is removed.

- **Rotate the deploy keys.** Each site has its own (`~/.ssh/mvxvest_deploy_mainnet` and `~/.ssh/mvxvest_deploy_devnet`), bound to its site's folder in `/home/mvxvest/.ssh/authorized_keys`, which is root's ([RELEASING.md](RELEASING.md) step 6). Make new ones, replace their lines on the server and remove the old ones from the laptop. Keep `rrsync -munge` in each line: without `-munge` the devnet key could upload a link to the mainnet site's folder and write through it. Then deploy both sites from the tip of main as above.

  Whoever held a key could also have deleted or rewritten the site's `version.txt`, which `deploy.sh` reads through the key before it replaces anything. It then refuses ("could not read version.txt" or "reaches the folder of" the other network) and uploads nothing, also when the name was left as a link or a folder. Check that each key's line names its own site's folder. Put the file back as the account that owns the folder, removing the name first so that a link left there is not followed: `sudo -u mvxvest rm -f /srv/mvxvest/mvxvest.io/version.txt` (`rm -r` when it answers "Is a directory") and then `echo "restored mainnet" | sudo -u mvxvest tee /srv/mvxvest/mvxvest.io/version.txt` (on devnet `devnet` and `/srv/mvxvest/devnet.mvxvest.io`). Then deploy again: the deploy writes the real one.
- **Make browsers drop what they kept**, for 30 days (the longest `expires` in `scripts/server/nginx-mvxvest.io.conf`). Send `Clear-Site-Data: "cache"` on every answer of both hosts; send `"cache", "storage"` only on requests for a service worker's script, which carry `Sec-Fetch-Dest: serviceworker`. `"storage"` on every answer would also end each visitor's wallet session at every page load. Add this to the nginx file, back up the server's copy, copy it, run `nginx -t` and reload:

  ```nginx
  # above the server blocks
  map $http_sec_fetch_dest $mvxvest_clear_site_data {
      serviceworker '"cache", "storage"';
      default       '"cache"';
  }
  # in each of the two app blocks, beside the other add_header lines
  add_header Clear-Site-Data $mvxvest_clear_site_data always;
  ```

  Checked in Chromium on 5 Dec 2026 with `"cache", "storage"` on every answer: the kept `/theme.js` and bundle were dropped at the next load; a service worker went once the browser's own update check brought the header. The split form above, Firefox and Safari are not tested. Once the repository's nginx file is on the server, no page can register a worker (`worker-src 'none'`) and `/theme.js` is asked for every time. A bundle changed in place keeps its name and is still kept for 30 days, so this step stays.
- **Tell holders** to end the site's session in xPortal and in any other wallet they connected: a script of the site could have copied it. Say from when to when the files were wrong.

**One member uses an approved action up.** Any member can send the perform and chooses its gas. With enough for the multisig and too little for the call, the call fails in the contract's shard and the action must be proposed and signed again. One key of three can hold up a pause or an upgrade that way. It cannot move funds.

1. **See who sent it.** Read the failed perform on the explorer: its sender and its gas limit, next to the gas the tool prints for that action.
2. **Ask that member** in a call, not in a message: their key may be stolen. A mistake happens (the 14M unpause of the devnet rehearsal): propose the action again. The second signer signs and performs in one session.
3. **If it was on purpose, if the key is stolen or if it happens again,** the other two vote to remove that member from the board before they propose the action again, in mvxsafe.io (`multisig.ts` refuses board changes). That vote has no call into another shard: a perform with too little gas fails in the multisig's own shard and keeps the action with its signatures. Then propose the action again and vote a new member in.

**A stuck key or a bounced payout.** In another shard than the contract, a payout is refused by a wallet frozen for the token and by a smart contract that cannot receive. Since version 4 only the refused token comes back and a wallet keeps its key: that takes one vote. A smart contract that cannot receive refuses its key as well, which takes a second vote. Under version 3, until 1 Nov 2026, the key came back with the payout, since one transfer carried both. The contract then holds what came back and nobody but the owner can send it on. Nobody is ever asked for recovery words, a seed or a key; the team never sends anything to sign.

1. **The holder reaches the team** through a private report on the repository's Security tab (**Report a vulnerability**) or an issue at https://github.com/foxsyai/mvxvest/issues if nothing about it is sensitive. They give the vesting's id and the transaction. No key, seed or recovery words are ever needed. A request is not proof that its writer controls the address it names: anyone can read a bounce on the explorer and write first, also under the holder's own issue.
2. **Establish whose it is from the events.** Read the transaction that bounced on the explorer: its events name the vesting, the key or the amount and the address it was going to. A key may have been sold: the holder at the time of the transaction is whom it belongs to, not always the vesting's beneficiary or creator. A surplus may have two owners when two payouts bounced: `getSurplus` gives the total and the events give each share. **Check that this payout was not sent already:** the site goes on showing the failed transaction to its holder after the payout was sent on. Look for the transaction in [MAINNET.md](MAINNET.md) (step 5) and for its amount in the contract's `surplusRecovered` events. The surplus should equal the sum of the bounced payouts not yet sent on: if it is less, one of them was already sent.
3. **The recipient is the address the events name,** once it can receive again: the issuer unfroze it or the contract was made payable. Another recipient is voted only on proof from the address the events name: a transaction sent from that address that names the vesting's id and the new recipient, for example 0 EGLD to itself with both in the data field. For a smart contract the contract itself sends it. One from the contract's owner on chain counts only when the contract is upgradeable: that owner can replace its code, so what it holds is in their reach anyway. The owner of a contract that is not upgradeable is often just the wallet that deployed it and has no say over what it holds. Each signer reads the owner and whether it is upgradeable on the explorer alone. The holder sends the transaction alone from their own wallet: it needs no key, seed or recovery words from anyone else. Each signer reads that transaction on the explorer alone. Without it the key or the payout waits until that address can receive. The zero address and the contract itself are refused.
4. **Vote it:**
   - a key: `propose recover-bounced <id> <Claim|Cancel> <erd1 to>`;
   - tokens: `propose recover-surplus <token> <erd1 to> <amount>`, in the token's smallest units, the amount the events show. The tool asks for the amount: without one the call would send the whole surplus, every bounced payout of that token. With two owners, one vote each with its amount. The tool refuses a payout with the amount or the recipient of one already sent or still pending. Such a one is right only when the events of another transaction that bounced show it or when the earlier one came back too: each signer checks that alone and then adds the word `again` at the end of each of the three commands. When the tool says that it could not read the earlier payouts, nobody signs or adds `unread` before reading them on the explorer.

   The second signer reads the events alone before signing. `sign` says whom the key was made for and warns when the recipient differs; for a surplus it prints the surplus next to the recipient. It refuses a key the contract does not hold and an amount above the surplus: a failed perform in the contract's shard uses the action up. A proposal the second signer declines does not lapse: each member who signed it runs `unsign <id>`, then any member runs `discard <id>`, at once.
5. **Record it** in MAINNET.md with the transactions: the one that bounced and the perform that sent its payout on. Step 2 of the next request reads this.

**A copy of the site, a look-alike collection or a fake new version.** Anyone can copy the site, issue keys that look like mvxvest's or announce a "new contract" or an "airdrop" in mvxvest's name. None of it touches the contract, but it can lead a holder to sign away a key or funds. The owners decide what is said.

1. **Check it** against what is real: the site at https://mvxvest.io (devnet at https://devnet.mvxvest.io), the contract `erd1…gmllsu` and its two collections `VESTKEY-f56bea` and `VESTCANCEL-ae94f5` ([MAINNET.md](MAINNET.md); `getClaimKeyCollection` and `getCancelKeyCollection` on chain). Every version so far was an upgrade of that same address by a vote, listed in CHANGELOG.md: no holder ever had to move a key or funds for one.
2. **Report it** where it lives: a look-alike domain to its registrar and to its host (the abuse contacts of the domain's WHOIS record); a look-alike collection to each marketplace that lists it and to MultiversX; a fake account or post to the platform that carries it. Keep the links and the times.
3. **Tell holders** on the project's channels and in a pinned issue on this repository: which site, collection or account is not mvxvest; the one real site, contract and collections; that mvxvest never asks for recovery words, a key or a signature in a message. A holder who already signed something for it reports it privately (the Security tab) with the transaction.
