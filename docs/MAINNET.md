# mvxvest on mainnet

Launched on 12 October 2026 with [scripts/src/mainnet.ts](../scripts/src/mainnet.ts), one checked step at a time, each step approved by Sebastian. The site is https://mvxvest.io: a private beta behind a password from 12 Oct 2026, public since 13 Oct 2026.

| | |
|---|---|
| Contract | `erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu` |
| Code hash | Version 5 since 23 Dec 2026: `4271ff128e5657a4d4065d3add7aebe9386b5cfd95aa44248bca85bcc4bc6a70`, the reproducible build (`multiversx/sdk-rust-contract-builder` v12.0.0, by digest). Version 4, 1 Nov to 23 Dec: `0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246`. Version 3, 22 Oct to 1 Nov: `65c689b9d0cefdc5e39e2d1f4e7110e0c3da787a8a56dbf163a3d59ce6e6101d`. Version 2, 14 to 22 Oct: `a7acbf22b8fdd8f1e624dfd1354aacae4ccb20c0ef5974e1946704359bab718a`. Version 1, 12 to 14 Oct: `fd32f4e161653fe2f5c5b673dc8f2786d718a21f4ec25b663c365afcf5a67d32`. |
| Code metadata | upgradeable, readable, not payable, not payable by smart contracts |
| Owner | the mvxsafe multisig `erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3`, quorum 2 of 3 |
| Claim keys | `VESTKEY-f56bea` (MvxVestClaimKey), green image `https://mvxvest.io/nft/claim-key-2.png` / `.svg` |
| Cancel keys | `VESTCANCEL-ae94f5` (MvxVestCancelKey), red image `https://mvxvest.io/nft/cancel-key.png` / `.svg` |
| Fees | Since 14 Oct 2026: 0.1% of each vesting in its own token, paid on top and sent to the multisig (`setTokenFee 10`), plus 0.1 EGLD per vesting (`setFee`). Free before and from 10 to 19 Dec 2026, when [both were voted to 0](#the-fees-off-then-on-again-10-and-19-december-2026). |

Both collections are owned by the contract. They cannot be frozen, wiped or paused. The NFT create role cannot be transferred. Holders cannot burn keys.

The roles, as read on 13 Oct 2026 (audit L4):
- **The contract holds every NFT role on both collections**, because `issue_and_set_all_roles` gives them all: NFTCreate, NFTBurn, NFTUpdateAttributes, NFTAddURI, NFTRecreate, ModifyCreator, ModifyRoyalties, SetNewURI and NFTUpdate.
- **Its code uses NFTCreate and NFTBurn; since version 3 also NFTUpdate** (`ESDTMetaDataUpdate`, to stamp a claim key while a claim holds it). The others could be used only by new code, which means an upgrade voted by the multisig.
- **The collections keep `canUpgrade` and `canAddSpecialRoles`.** Only their owner, the contract, can use these properties, again only through new code.
- **What these roles cannot do:** updating a key acts on the caller's own NFT. The contract therefore cannot change keys its holders own: version 2 marks new keys only; version 3 stamps a key only while a claim holds it.

## Transactions

| Step | Transaction |
|---|---|
| Deploy | `4a957d4fc025bed30fc75f63db3e7621132b1afd07866a81972ae72cc24f7aaf` |
| Pause creation | `b3de35e82f8575f0e3556142724c7ced2889859f799d74153aec129a1b90aeca` |
| Issue claim keys | `9dfd83ef44f4c52b635350e6c8a7e31667cbca3c23dc5663fbac1e88657fd275` |
| Issue cancel keys | `a320a152293ab2f6e05078775817abc10a01b34c146ca5cccd36353dfe796921` |
| Holders cannot burn claim keys | `a2001239ce6a9b286b02a6d1d19db96e67f6b592aba73b4a008d696f2e7859e5` (ESDTUnSetBurnRoleForAll checked) |
| Holders cannot burn cancel keys | `82732d52c1364459a48b0c58b9cdfe518be26fa82d6e4b1289f8d3018dd5b97e` (ESDTUnSetBurnRoleForAll checked) |
| Claim key image | `060dd2937c02c6dc2c6a0d21c7fdd363064820b5bf263ab689a5412597756776` |
| Cancel key image | `73e24b11107270796f2a6fa721faf7f5f0dd5251d995d8f26175ada3ed6046a7` |
| Unpause creation | `61dcc3dc8a90ed0a451f38b4015f0b7b63dbf53fdd35013ee3cc1cb7994a9bd7` |
| Ownership to the multisig | `983087ff6c4675111d21f112ad41044aedfbef8055f99615312387910d524eb7` |
| Leftover 0.114 EGLD to the multisig | `4471a3a89e27467c277c262cb7ddd9ea1c9e3a8174cc4a0485b2cd5d854ff825` |

The deployer wallet `erd17yc20n8f4crqnu9f545p89gyts60ajag2ja5g7wu8lw5gc3duc2qzvrqwa` is empty and owns nothing. Its key was deleted after the sweep (shredded on 12 Oct 2026, with Sebastian's agreement). Every owner action from now on is a vote of the multisig. That covers pausing, the fee, upgrades and returning bounced keys.

The gas each step needed is in [MEASUREMENTS.md](MEASUREMENTS.md).

## Milestone 4: the in-house test (13 October 2026)

Done by Sebastian on https://mvxvest.io with real wallets, then checked on chain. Wallets:
- creator `erd16pe7…zvjwd`;
- first beneficiary `erd1u05m…gw5esx`, a wallet with a guardian;
- second wallet `erd1q83m…r3s7j4`, also guarded.

| Step | On chain |
|---|---|
| Create 2 × 100 FOXSY (`FOXSY-5d5f3e`), cancelable, linear over 1 hour, one transaction | #1 for `erd1u05m…`, #2 for `erd1q83m…` |
| Claim from #1 | 13.666667 FOXSY to `erd1u05m…` |
| Move #1's claim key (`VESTKEY-f56bea-01`) to `erd1q83m…` and claim there | 10.111111 FOXSY to `erd1q83m…` |
| Cancel #2 with its cancel key | 60.277778 FOXSY back to the creator; the vested 39.722222 stays for the beneficiary |
| Claim #2's vested part | 39.722222 FOXSY to `erd1q83m…`; #2's claim and cancel keys are burned |

The contract then held exactly 76.222222 FOXSY, which is what #1 still owes (100 − 23.777778). Its FOXSY surplus was 0.

The test found two problems, both fixed and live the same day:

- **f955bf6:** copying an address from another window made the form judge the line.
- **7a0114d:** a guarded wallet (2FA) could not create anything. The network refuses even to simulate a guarded account's transaction that does not name its guardian. The page only named the guardian after the simulation.

The page also explains its figures now (d4ce0d7): "vested = claimed + claimable · not vested yet".

## The first owner vote (14 October 2026)

The first vote of the owner multisig on mainnet, through mvxsafe.io (commit 7fda7bb), sent from wallets with guardians. It was `setFee 0`, harmless because the fee was already 0. It proved the board can propose, sign and carry out a call on the contract. It also measured mainnet's gas for it.

| Step | By | Transaction | Gas |
|---|---|---|---|
| Propose (safe action #1) | `erd1u05m…gw5esx` | `5b79069670bc80bf8dda77e7f5995e90b614e27ad88ec2529848fcdce3ce9f6c` | 6.0M |
| Sign | `erd1q83m…r3s7j4` | `fe2a82328e73013108a23a224c3c947cfe462da42df366213a8fbfc2962a8d8d` | 5.2M |
| Carry out | `erd1q83m…r3s7j4` | `88019b1a43688bdb913e7317d232986b99b6f6e98c5803e674a9592feca3bd9b` | 19.25M |

The call reached the contract with 13.2M and answered `@00`; the callback came back with 9.45M. `getFee` reads 0.

Until a mainnet upgrade had been measured, upgrades were carried out with at least 118.5M gas, in mvxsafe and in `scripts/src/multisig.ts` alike. Version 2's upgrade then measured the same as devnet (below), so the floor was dropped (254a3e5).

## Version 2 (14 October 2026)

The contract was upgraded to version 2 by a vote of the owner multisig, through mvxsafe.io, from wallets with guardians, following DEPLOY.md's runbook. The version had been audited twice ([first audit](reviews/2026-10-13-fable-audit.md), [second audit](reviews/2026-10-14-fable-audit-v2.md)) and rehearsed on devnet.

| Step | By | Transaction | Gas |
|---|---|---|---|
| Source deployed: `erd1qqqqqqqqqqqqqpgqzywreqymt6j00wta43v7zvmrk4yz5xal6qls2j5m2c` (shard 1, not upgradeable) | `erd1u05m…gw5esx` | `80eca3d4d8e1aba18f2dcf9ea7d2dfbb62ad85e2d26ded6fef436ef28cb1cea7` | 108.8M, 0.0824 EGLD |
| Upgrade proposed (safe action #2) | `erd1u05m…gw5esx` | `dc2e1efb7d1f06d4213636564d8164ed970fafc40d2fc76d46591e26065cd85a` | 6.4M |
| Signed | `erd1q83m…r3s7j4` | `ac483fc8c60aa78bd7e27ec6fb48532bd78c1c1dd5015d54321dbee8ec9423b4` | 5.2M |
| Performed | `erd1q83m…r3s7j4` | `c6ef96cfc2e7318596f4e96702b80366d058dc5febbdf4380bd0a11517a34d41` | 118.55M, 0.0013 EGLD |

**The code:**
- Code hash `a7acbf22b8fdd8f1e624dfd1354aacae4ccb20c0ef5974e1946704359bab718a`: the reproducible build of `main` at 1db9b1c, also built by CI.
- The source's code, read from the chain, is byte for byte the release file.

**Gas:** the upgrade itself used 8.50M and the callback 3.39M, as on devnet.

**Checked on chain against a snapshot taken before the upgrade:**
- the code hash is the release's;
- the owner is still the multisig and the contract is still upgradeable, readable and not payable;
- vestings #1 and #2 are stored byte for byte as before and the vesting count is still 2;
- the FOXSY and EGLD totals are unchanged and the surplus is 0, with the contract still holding 76.22 FOXSY;
- the key collections, the fee (0), the fees accrued (0) and the pause flag (off) are unchanged;
- `getLimits` answers 49 and 32, `getTokenFee` 0 and `getMaxTokenFee` 200.

### The fees voted (14 October 2026)

Proposed by `erd1q83m…r3s7j4`; signed and carried out by `erd1u05m…gw5esx`. Each perform called the contract and got `@00` back.

| Vote | Propose | Sign | Perform |
|---|---|---|---|
| `setTokenFee 10` (0.1%), safe action #3 | `3fac6dac88d8e1a50e7208f013eb733722a782311d80c5bdb4860c0b3146e6ca` | `110383cd55e0e012b86a2c0bcff9e190863dca6408fc3da351fc0e7399ac7c9e` | `e23757543026efe1e2d211f288aef2d1f0edea5fd60be42ad1ff2cfafd92c509` (19.35M) |
| `setFee 0.1` EGLD, safe action #4 | `38775712eeaa6db1b71b3649c0859264a4838961739eeb33c10d0d32215b92be` | `b9a24fcf7cd91748f0219b57e1696a49ba69348ff14844db42e6cf3648e9264d` | `15debcb51c664b19dde5a24ad96cddf14ce5380841418d112d0cdaa73335071e` (19.45M) |

Then `getTokenFee` read 10, `getFee` 100000000000000000 and `isCreationPaused` 0.

Version 1's code hash was then removed from the site's list (c64fa34, the runbook's step 8).

## Version 3 (22 October 2026)

The contract was upgraded to version 3 by a vote of the owner multisig through mvxsafe.io, following DEPLOY.md's version 3 runbook. The version had been audited by three reviewers (contract, red team, operations), passed three rounds of the merge gate's review and was rehearsed on devnet the day before (DEPLOY.md).

| Step | By | Transaction | Gas |
|---|---|---|---|
| Source deployed: `erd1qqqqqqqqqqqqqpgqnf44gv7pz2nm8gxh4cw5nvys4wemtns86qlsw5gwjs` (shard 1, not upgradeable) | `erd1u05m…gw5esx` | `e6dda87829e49fd136a435298d9a34e46b2265cc51b243c051ca261949621a12` | 116.7M, 0.0884 EGLD |
| Upgrade proposed (safe action #5) | `erd1u05m…gw5esx` | `072e1c7d937ad061001f352ec9b34dac6f0da856eef2a3a6d2b62310c1db4adc` | 5.3M |
| Signed | `erd1q83m…r3s7j4` | `38f26a05778ff03f6eb579563c5fd8f783d16040009f01d6ddef20ec2ee21cf1` | 4.3M |
| Performed | `erd1q83m…r3s7j4` | `de19ced6d30680521f816ca9bb7573c11739521bebfe6de8ee0f0b97b82bfaca` | 26.35M, 0.0004 EGLD |

**The code:** code hash `65c689b9d0cefdc5e39e2d1f4e7110e0c3da787a8a56dbf163a3d59ce6e6101d`, 29,327 bytes: the reproducible build of `main` at 846afbe, also built by CI. The source's 29,327 bytes, read from the chain and hashed, are byte for byte the release file.

**Gas:** the upgrade itself used 9.10M; the callback answered `@00`.

**Checked on chain after the upgrade:**
- the code hash is the release's; the owner is still the multisig; the contract is still upgradeable, readable and not payable;
- the vesting count is still 2; `getClaimKeyStatus(1)` answers what `getVesting(1)` does;
- the FOXSY totals are unchanged (deposited 200, claimed 63.499999999999999999, refunded 60.277777777777777778, owed 76.222222222222222223, the contract's balance); surplus and deficit 0 for FOXSY and EGLD;
- the fee (0.1 EGLD), the token fee (10), the fees accrued (0), the pause flag (off) and the limits (120, 49, 32, 64, 30 years, 100) are unchanged;
- `isKeyStamping` answers true.

**The first stamp on mainnet (the runbook's step 7, 22 Oct 2026).** `erd1u05m…gw5esx` (shard 1, the contract is in shard 0) created vesting #3 for itself: 0.05 EGLD, linear over one hour, cancelable, label "Stamp test", paying 0.15005 EGLD in all (`1aff41d87764057467abc33fe937424fe9945866b277a77dbe6df6deac9dc5ad`, 14.07M gas). Its claim key `VESTKEY-f56bea-03` was minted as "Vesting #3 claim key, cancelable". About ten minutes later one claim (`717e7f89014c355712865652a9e14cc1c445a2dbc0ed7f2df0eef307d3846ba6`, 7.99M gas) paid 0.013916666666666666 EGLD and returned the key as "Vesting #3 claim key, cancelable, 27% claimed", attributes `tags:mvxvest,vesting;vesting:3;token:EGLD-000000;cancelable:1;claimed:13916666666666666`, the same two mvxvest.io images and the contract as creator; the holder's own copy in shard 1 shows the same. `getDeficit` for EGLD stayed 0.

## Version 4 (1 November 2026)

The contract was upgraded to version 4 by a vote of the owner multisig through mvxsafe.io, following DEPLOY.md's version 4 runbook. The version came from the [fifth audit](reviews/2026-11-01-fable-audit-5.md), was audited on its own and rehearsed on devnet first. Each signer checked the source's hash against CI's printed hash in mvxsafe.io.

| Step | By | Transaction | Gas |
|---|---|---|---|
| Source deployed: `erd1qqqqqqqqqqqqqpgqtlxzq4a6p9qj0k95ecsxnfjy2ks9zsj56qlsg3wlxu` (shard 1, not upgradeable) | `erd1u05m…gw5esx` | `89cebf9f2266b0edb6dddc9af7f6242c74a7cbb1bc64d2c6ff7fbc88acdf0f76` | 117.23M, 0.0888 EGLD |
| Upgrade proposed (safe action #6) | `erd1u05m…gw5esx` | `c680d8fcfe7bd166d2e7ed65be3cc7eac5dd7263267af5e54c5a453b9b4ebba4` | 5.26M |
| Signed | `erd1q83m…r3s7j4` | `d80fb93ee90207eebe139f0cae03ac7bf805e5f5a19143451fd47248c1288cc8` | 4.26M |
| Performed | `erd1q83m…r3s7j4` | `69fa1b43a0e5e3f738bf1afe219c8692c446f61fff9ee2cc2ceb4c1734f43170` | 26.45M, 0.0004 EGLD |

**The code:** code hash `0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246`, 29,464 bytes: the reproducible build of `main` at a281583 (tag `contract-v4`), also built by CI. The live code, read from the chain and hashed, is byte for byte the release file.

**Checked on chain after the upgrade:**
- the code hash is the release's; the owner is still the multisig; the contract is still upgradeable, readable and not payable;
- the vesting count is still 3; `getClaimKeyStatus(1)` answers what `getVesting(1)` does; the live claim keys are where they were, with their names;
- the balances are unchanged: 76.222222222222222223 FOXSY and 0.136083333333333334 EGLD; surplus and deficit 0 for both;
- the fee (0.1 EGLD), the token fee (10), the fees accrued (0.1 EGLD), the pause flag (off) and the stamp (on) are unchanged.

**The first claim on version 4 (2 Nov 2026).** `erd1u05m…gw5esx` claimed the rest of vesting #3 (`b1ffffd4d5f4fd5f29f4b4a88d8d1148fa34b19c3d86f33031fdba0f96b28a67`, 6.05M gas of 8.50M). It paid 0.036083333333333334 EGLD and burned `VESTKEY-f56bea-03` as a last claim does. With the claim of 22 Oct that is exactly the 0.05 EGLD vested. After it the contract holds 76.222222222222222223 FOXSY and 0.1 EGLD, the fees accrued; surplus and deficit 0 for both.

## The fees off, then on again (10 and 19 December 2026)

The owner multisig voted both fees to 0 on 10 December and back to the same values on 19 December. Proposed by `erd1u05m…gw5esx`; signed and carried out by `erd1q83m…r3s7j4`. Each perform called the contract and got `@00` back. The code did not change: version 4 throughout.

| Vote | Propose | Sign | Perform |
|---|---|---|---|
| `setFee 0`, safe action #7, 10 Dec | `8fb629ce2e6ce60d3b207321e0005ec8092f3358d452078ac38b691a386d3425` | `e9e87f9cc4fbf16852b54a975b7a7d8b71b0b07a496f80019b521c7081e5d8fb` | `71480adafbea1613b71a7b71e97cda4128c3b2c8d583b8654d18fbdc89b436bd` (19.55M) |
| `setTokenFee 0`, safe action #8, 10 Dec | `e6b96e4f775db63ca0ec240ffaeca83a128a633e8621e9732243e14364d51a9a` | `52613511378c70a39edfec431ccd2dc32a677d553d03cd948558ab90473c1104` | `729509dde954b9f37b274cbda6ac0e4db93ce3c7def5619e1381da456fa7f1d2` (19.55M) |
| `setFee 0.1` EGLD, safe action #9, 19 Dec | `880760dedb5dcc9f96587f786599321e1756a283974e0992b5bb50857af0de6e` | `35080b1b96e18efa0f39a48be160d96e2e73986fa7963ee7a12b3cb4c012d5b5` | `1a564e1bb79d70861d3adbc69fbcab2bcb8dfe9f4f2d55a404425582dbe48ba4` (19.65M) |
| `setTokenFee 10` (0.1%), safe action #10, 19 Dec | `a20c984996ba4ad73625e4c11229cba34a0dd621c10f85c0bc0f6a2ab71cc7b9` | `12a6f2653e55de1337b05495ab390876639a9ee94e0e65348192cd31a04316b6` | `dda7a7787221e8608ba5108dbd46ff7bf7fd484a750d1627913250e800def78e` (19.55M) |

The contract charged no fee for a creation from 16:04 UTC on 10 December to 16:48 UTC on 19 December. Read on 23 December: `getFee` 100000000000000000 and `getTokenFee` 10.

## Version 5 (23 December 2026)

The contract was upgraded to version 5 by a vote of the owner multisig through mvxsafe.io, following DEPLOY.md's [version 5 runbook](DEPLOY.md#version-5-on-mainnet-the-runbook). The version closes the sixth audit's A6-FND-02 with one check in `create` and `createBatch`. It was [audited on its own](reviews/2026-12-23-fable-audit-v5.md) and [rehearsed on devnet](DEPLOY.md#version-5-rehearsed-on-devnet-23-dec-2026) first. The site came before the vote: release v0.2.6 accepted both versions, so no page showed the banner.

| Step | By | Transaction | Gas |
|---|---|---|---|
| Source deployed: `erd1qqqqqqqqqqqqqpgqfnt2h8v7rs4eyktywndqrjlmrvegjcdq6qlsrsz20s` (shard 1, not upgradeable) | `erd1u05m…gw5esx` | `b4144054a1de2802fd8c98f349de6d6200f2744dcad94a7e3c865365500752f8` | 117.45M, 0.0890 EGLD |
| Upgrade proposed (safe action #11) | `erd1u05m…gw5esx` | `b56eafde7a8ff8e500ffbb4532479aafafea1ee7d9917be294e40c1723ccf406` | 5.26M |
| Signed | `erd1q83m…r3s7j4` | `5dfe8fb3aa800f6aa568dad7e5d2cc99b8dd3bceeeb098157778dd690534651d` | 4.19M |
| Performed | `erd1q83m…r3s7j4` | `ace23cf8d8fa8df0197b921c532ad8671d9cec48601b038b293622f8b32cffd0` | 85.25M, 0.0010 EGLD |

**The code:** code hash `4271ff128e5657a4d4065d3add7aebe9386b5cfd95aa44248bca85bcc4bc6a70`, 29,521 bytes: the reproducible build of `main` at d401153 (tag `contract-v5`), also built by CI. The live code, read from the gateway and hashed, has the release's hash.

**Checked on chain after the upgrade,** against a reading of the same evening before it:
- the code hash is the release's; the owner is still the multisig; the contract is still upgradeable, readable and not payable;
- the vesting count is still 12 and every `getVesting` answers what it did;
- no total is longer than 100 bytes: the longest is 11;
- the balances are unchanged: 167,505,091.58 FOXSY and 0.1 EGLD; `getTokenTotals` too; surplus and deficit 0 for both;
- the limits, the fee (0.1 EGLD), the token fee (10), the pause flag (off) and the stamp (on) are unchanged.

**The first creation and claim on version 5 (the runbook's step 6, the same day).** Vesting #13, 10 FOXSY, was created through mvxvest.io from a wallet in shard 1 with an end already past, so it had vested in full at once (14.87M gas of 18.43M). It paid 10.01 FOXSY and 0.1 EGLD; the token fee of 0.01 FOXSY reached the multisig. One claim paid exactly 10 FOXSY and burned the claim key (6.31M gas of 8.56M). The other 12 vestings did not change.
