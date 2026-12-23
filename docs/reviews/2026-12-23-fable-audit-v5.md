# Contract version 5: its own audit (Claude Fable 5.2, 23 December 2026)

One reviewer, Claude Fable 5.2 at max effort, audited version 5 on the branch `contract-v5` at c195414: the tests of 68ab453 and the change of c195414 on top of `main` at 10627b2. Version 5 adds one check: `create` and each entry of `createBatch` refuse a total longer than 100 bytes, which closes the sixth audit's A6-FND-02 ([CONTRACT_SPEC.md](../CONTRACT_SPEC.md) section 5, [DECISIONS.md](../DECISIONS.md) #12).

The questions: is the limit right and in every path that creates a vesting, before anything is minted, booked or paid? Can any other single transfer still be asked to carry more than 100 bytes in a way that cannot be undone? Does the upgrade from the code mainnet runs keep every vesting and key? Do the tests prove what they claim? Do the documents tell a signer the truth?

The rule of every round: a finding is a test that fails on the audited code; exact evidence where no test fits. Then Claude Opus 5.5 writes the fix. What could not be proven is listed as such.

**Bottom line:**
- **No High, no Medium, five Low.** The check is right and the upgrade could not be broken. Every Low is fixed in pull request #63.
- **The limit:** on the value, 2^800 - 1 taken and 2^800 refused, leading zeros ignored; the same as the protocol's at mainnet's versions. Its place: `create_one`, the only writer of a vesting, before the id, the mint and storage.
- **Every other single transfer fits once each total does:** a claim or a cancel pays no more than the total (merged payouts of several keys may exceed 100 bytes: the call is refused whole with nothing booked; each key works alone); a batch's token fee is at most 49/50 of 2^800 at the caps; `recoverSurplus` takes an amount; `claimFees` is in EGLD; `recoverBouncedKey` sends one key.
- **The release:** a reproducible build from a clean export gave the same 29,521 bytes and code hash `4271ff12…6a70`. The version 4 file of the upgrade tests is mainnet's code, `0e9ebff7…`.
- **The upgrade, replayed on mainnet's storage** (read at block 46245700): version 4 and the upgraded version 5 gave the same answers to 224 view calls, 31 transactions and 32 state dumps. A call costs about 5,700 gas more, a created vesting about 4,115 more.

## Findings

| # | Severity | Finding | Fix |
|---|---|---|---|
| V5-1 | Low | The batch test put the oversized entry last of two, so a check on a batch's last entry only passed every test (proven with that mutant: 272 tests green). | The entry stands first, in the middle and last, among 3 and among 49 (`v5audit_go_vm::create_batch_refuses_the_entry_too_large_in_every_place`, 026e933). |
| V5-2 | Low | The sixth audit's report still said A6-FND-02 was open and its test ignored. | The report says version 5 closes it; the runbook's last step lists it (32d916b). |
| V5-3 | Low | CONTRACT_SPEC said no such vesting exists on mainnet, undated and citing DECISIONS, which does not say it. Version 4 can still take one until the vote. | Dated (23 Dec 2026: 12 vestings, the longest total 11 bytes); the runbook reads every total again after the vote (32d916b). |
| V5-4 | Low | The runbook said the site gets the refusal in the contract's words. The site pays the total and its fee as one transfer, which the protocol itself refuses above 100 bytes before the contract runs. | Corrected; nothing in the site depends on the check, under version 4 as under version 5 (32d916b). |
| V5-5 | Low | "Could never pay out" was too strong: a version 4 vesting of 1.5 x 2^800 still claims and cancels while no more than 100 bytes are due at once. "More than 2^800" meant "2^800 or more". A test header quoted one protocol message for two. A scenario step id was left from the scenario it was made from. | Reworded; the vesting is a control test (`v5audit_go_vm::control_a_v4_vesting_above_100_bytes_still_claims_and_cancels_after_the_upgrade`, 026e933 and 32d916b). |

The audit's other controls, all passing: a cancel of two maximum totals at once is refused whole and each refunds alone; the token fee of the largest batches at the highest fee fits one transfer.

The merge gate's Claude review of #63 then found two more Low points, both fixed in the same pull request: nothing pinned the version 4 file to mainnet's code hash (now `scripts/src/contract_wasm_files.test.ts`, which fails with another build in its place); the documents still called this audit to come (this report and the places that link it).

## Not proven, left to the devnet rehearsal

- **Shards:** the scenario runner has one shard. On mainnet the contract is in shard 0 and the owner in shard 1. The protocol's sources refuse a value over 100 bytes on the sender's side, before any balance moves.
- **The VM:** mainnet runs a newer VM than the runner (mx-chain-vm-common-go v1.7.4 and mx-chain-vm-go v1.5.54 against v1.6.0 and v1.5.43). The rule is the same per entry in the tagged sources. The devnet rehearsal is the first run of version 5 on mainnet's VM.
- **The source deploy's gas:** version 4's 117.23M was measured before VM hardening v1. The rehearsal measures version 5's.
- **Claim all with a griefer's keys:** a holder sent several keys of one made-up token near 2^800 each finds a claim of them all refused whole until the set is split. The spec says so and the site offers to claim half; this was read, not clicked.

**After the rehearsal** (the same day, [DEPLOY.md](../DEPLOY.md#version-5-rehearsed-on-devnet-23-dec-2026)): version 5 ran on the node release mainnet runs, refused a total of 2^800 units there and took one of 2^800 - 1 in a simulation. The upgrade and a claim crossed shards. The source deploy took 117.34M gas. Not tried: a payout of more than 100 bytes across shards and the last point above. The owners then voted version 5 and it is live on mainnet since the same day ([MAINNET.md](../MAINNET.md#version-5-23-december-2026)).
