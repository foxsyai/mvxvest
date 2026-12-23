# Sixth audit: theft, copies and forks, before the announcement (Claude Fable 5.1, 5 December 2026)

Eight reviewers worked in parallel on `main` at ea6ca29, each on one area, all against one question: can anyone take, block or redirect vested value? Can anyone make someone sign something other than what they read?
- **FUNDS**, the contract's money paths, its books and what the owners can reach;
- **KEYS**, keys, stamps, schedules and what the pages say about them;
- **PROTO**, what the MultiversX protocol allows against the contract and its upgrades;
- **SIGN**, whether what people sign is what they read, on every wallet;
- **WEB**, the site as a target and its supply chain;
- **OPS**, the owners' tools, the merge gates, the deploy and the server;
- **FORK**, what a copy of the code or of the site can do to holders and what someone who runs their own copy needs;
- **RED**, a red team that plays whole attacks across those areas.

The rule of every round: a finding is a test that fails on the audited code; exact evidence where a test does not fit. Then Claude Opus 5.5 writes the fix and the same test passes. What could not be proven is listed as such. The merge gate's Claude review then read the fixes.

**Bottom line:**
- **Nobody can take funds.** No reviewer found a way to move locked value anywhere a vesting's terms and keys do not send it. Mainnet's books, read again from raw storage, match to the last unit. A clean reproducible build gives the exact code hash both networks run.
- **One Critical, A6-SGN-02: the box on Create could show other addresses than the ones the site built.** A crafted file could make the box show lines to two addresses while the vestings went to two others: a bare carriage return, invisible characters or a long run of spaces made the box and the importer read different lines. Creating needs the creator to paste that file and sign. Fixed: the site reads exactly the lines the box shows and lists every address and amount in a table under the box and in the review.
- **Four High.** The guides' Ledger check rested on a wrong figure for the Nano S Plus and Nano X (A6-SGN-01). The site said who controls the contract from constants and never asked the chain (A6-FRK-01). One crafted lockfile line could make a frozen install fetch a package from any address (A6-RED-01). All three are fixed. The fourth, A6-OPS-01, was about the web server's accounts; the owner changed the server on 8 Dec 2026.
- **A protocol change broke the owners' upgrade.** Since MultiversX's VM hardening on 3 December, the multisig's perform of an upgrade needs about 85M gas; the tools' 26.3M would fail (A6-PRO-01). No upgrade was attempted. The tools now count the new charge, rehearsed on devnet.
- **The contract is unchanged.** One Low finding in it (A6-FND-02) waited for the next contract upgrade; version 5, built on 23 Dec 2026, closes it (CHANGELOG.md).

## Signing and the site

| # | Severity | Finding | Fix |
|---|---|---|---|
| A6-SGN-02 | Critical | Create's box and its importer read different lines. | A bare carriage return ends a line; invisible characters, unusual spaces and over-long lines are refused by line number; a first line is a header only when it reads as one; a table of every address and amount under the box and in the review. |
| A6-SGN-01 | High | On a Nano S Plus or Nano X the guides' second check compared too little of the contract: for several keys or a token's vesting, a look-alike contract found in seconds passed it. It needs a reader on a copy of the site. | On those models the guide makes the site's address the check that counts, for every action. |
| A6-FRK-01, A6-FRK-03 | High, Medium | The guide's check box named the owners' quorum, the board and the key collections from constants. | Read from the chain; a difference is said. |
| A6-FRK-02 | Medium | An empty list of code hashes or an empty owner in a config turned the warning off without a word. | "Not checked". |
| A6-FRK-08 | Medium | The guide told a buyer to check a key on sale "by its number"; a look-alike collection got "No such token on this network." | Check by the full identifier; the page says a look-alike is not an mvxvest key. |
| A6-PRO-02 | Medium | An EGLD vesting could not be created from a wallet in shard 0 or 2: the cost estimate failed and the site read that as a refusal. | A simulation sets the gas when the estimate cannot. |
| A6-KEY-01 | Medium | After 2,000 newer vestings of a token, the Token page showed a cancelable lock with no word that it could be pulled back (the fifth audit's RT-2 fix got round). | The page counts cancelable vestings older than its list. |
| A6-RED-04 | Medium | The vesting page named a key by a number that reads as another key's identifier. | Keys are named by their identifier. |
| A6-SGN-03 | Low | `send()` posted whatever the wallet handed back. | Only the transaction that was asked for. |
| A6-SGN-04 | Low | A cancel showed less of the contract on a Stax, Flex or Apex P than the guide's own bar. The guide gave the cancel no rule. | The cancel has the claim's rule. |
| A6-KEY-02 | Low | A contract holding a cancel key was shown by 30 bits of its address. | Contract addresses show the characters after the shared prefix. |
| A6-KEY-03, A6-KEY-04 | Low | Past the API's window of keys the site dropped the wrong ones. The list of cancel keys kept 100. | Keys past the window are asked by name; every cancel key is listed. |
| A6-KEY-05 | Low | A cancel key looked up by its identifier gave no word that it is the cancel key. | Said. |
| A6-KEY-06 | Low | The buyers' advice covered a purchase, not an offer accepted later by a holder who claimed first. | Never leave an offer on a claim key or its collection. |
| A6-KEY-07, A6-WEB-04, A6-WEB-05 | Low | A creator's label could close the site's quotation itself. One that cannot break widened the page so the "unverified" mark left a phone's screen. | The label sits in a box of its own and wraps anywhere. |
| A6-RED-05 | Low | "Claimable now" stayed the figure of the moment the page opened. | The page reads again while open. |
| A6-WEB-06 | Low | After one good answer, a code check that failed said nothing. | Said. |
| A6-FRK-05 | Low | A copy served from another address never noticed. | The page says it is a copy. |
| A6-FRK-07 | Low | The built page carried none of the server's protections. | It carries the server's content policy and refuses to run inside another site's frame. |
| A6-FRK-09 | Low | Nothing on the site or in the runbook covered a fake "new version". | The guide: an upgrade keeps the address and the keys; the runbook has a case for look-alikes. |
| Review of #20 | Low | Past the API's window, cancel keys were asked about from the newest vesting number, which cancel numbers run behind. Found by the merge gate's review of the fixes. | From the newest cancel key, found by a binary search. |
| Review of #20 | Low | The scripts still offered a testnet build, which the build now refuses for want of a host. Found by the same review. | They offer devnet and mainnet. |

## Owners' tools and recoveries

| # | Severity | Finding | Fix |
|---|---|---|---|
| A6-FND-01, A6-RED-02, A6-OPS-02 | Medium | The runbook sent a bounced key or payout to "a wallet of theirs", taken from whoever asked first. | It goes to the address the chain's events name; another address only after a transaction from that address names it. Nobody from the team writes first. |
| A6-PRO-01 | Medium | The upgrade's perform budget did not count VM hardening v1's charge for call data. | Counted: 26.3M fails in the multisig on devnet, 85M passes. Transactions in [DEPLOY.md](../DEPLOY.md). |
| A6-RED-03 | Medium | "All of it" could pay one holder with another holder's bounced payout. | `recover-surplus` needs an amount. |
| A6-FRK-04 | Medium | The tools never compared the multisig they were given with the contract's owner. | They read the owner. |
| A6-FRK-06 | Medium | Nothing told someone running their own copy what to change or what their users depend on. | README "Running your own copy", NOTICE, credits to Pulsar Money and MultiversX. |
| A6-FND-04 | Low | A declined proposal stayed one signature from being carried out. | `unsign`; `discard` waits until no signature is left; `status` lists every pending action. |
| A6-FND-05, A6-FRK-12 | Low | The launch tool could hand the contract to a multisig one wallet can upgrade. It handed it over only after it was open. | Refused; the hand-over happens while paused. |
| A6-FND-03 | Low | The README's list of owner powers was incomplete. | Complete. |
| A6-PRO-03 | Low | The release hash a signer derives alone followed a builder cache any earlier build can change. | The cache is emptied around the reproducible build. |
| A6-FND-02 | Low | `create` accepts a total over 100 bytes that no transfer can pay out. Only a token minted past that size reaches it. | Closed by version 5 (built 23 Dec 2026, live once the owners vote it): `create` and each entry of `createBatch` refuse such a total; the test runs again ([CONTRACT_SPEC.md](../CONTRACT_SPEC.md) section 5, [CHANGELOG.md](../../CHANGELOG.md)). |

## Supply chain, CI and the server

| # | Severity | Finding | Fix |
|---|---|---|---|
| A6-RED-01 | High | A lockfile entry with its own download address passed a frozen install and every gate. | Refused before the install, in CI and in `deploy.sh`. |
| A6-RED-07 | Medium | A file changed in `node_modules` or in pnpm's store shipped under the commit's name. | A forced install and `pnpm store status` before the build. |
| A6-OPS-03 | Medium | CI's status could never be posted for a pull request from a fork. | Found by commit and repository among the open pull requests. |
| A6-OPS-01 | High | The account that deploys the server's other sites could write both mvxvest sites' folders: whoever held one of its keys could replace mvxvest.io. | Changed on the server on 8 Dec 2026. mvxvest uploads as an account of its own, with one key per site that can only use rsync on that site's folder (`rrsync`), in a folder the shared account cannot write. `deploy.sh` reads the folder's `version.txt` through the key and refuses the other network's (`scripts/release/tests/deploy.test.mjs`). The checker found both sites byte for byte the signed v0.2.1 before and after the old folders were moved away. The certificate challenge followed the same day: it is answered from `/srv/mvxvest/acme`, which only root can write, as mvxsafe's. v0.2.2 (9 Dec 2026) was the first release uploaded through the new account; the checker found both sites byte for byte v0.2.2 afterwards and the old folders were deleted. |
| A6-WEB-01, A6-OPS-04 | Low | The dependency gate was red since 1 December and nothing said so. | Patched; a daily check. |
| A6-OPS-05, A6-OPS-06 | Low | `deploy.sh` shipped what changed while it ran and the target of a tracked symbolic link. | Its gates run again after the build; links are refused. |
| A6-OPS-07 | Low | The secret scan did not know MultiversX wallet files. | It does. |
| A6-OPS-08 | Low | What steers the AI review could be added without a hand check. | Checked by hand. |
| A6-WEB-02, A6-WEB-03, A6-OPS-09 | Low | After a bad hour on the server, a service worker or a cached `/theme.js` could outlive the clean deploy. | `worker-src 'none'`, `/theme.js` revalidated, a runbook step that makes browsers drop what they kept. |
| A6-RED-06 | Low | The pictures keys show are files on the site's server. | Each signed release lists them and the checker compares one key of each collection. Since A6-OPS-01 only mvxvest's own upload keys and the server's administrator can change them. |
| A6-FRK-10, A6-FRK-11 | Low | The repository names no site. The collections and the contract carry no registered identity. | The owner's, in GitHub and MultiversX's registries. |

## Signed releases

The sites are now released signed ([RELEASING.md](../RELEASING.md)). `release.json` lists every file of both sites, the headers each host sends and the contract on both networks, signed with FOXSY's release key. `node scripts/release/verify.mjs` checks both sites and the chain against the newest release, with Node and a clone, nothing installed.

## Not proven, so not fixed

- What a Nano S Plus or Nano X screen shows was read from the Ledger app's source, not seen on a device. The guide's rule does not depend on the figure.
- Whether the AI review can be talked into passing a pull request: a model question. The hand check of what steers it and the owner's reading remain the gate.

## Checked sound

- **Money:** `claim` pays only the caller that sent the key; `cancel` pays what has not vested to the caller only; the owners' recoveries reach only what bounced. Without an upgrade the owners cannot touch a vesting whose keys are with holders. Mainnet's books from raw storage: owed equals balance to the last unit, fees equal the EGLD balance.
- **Keys and schedules:** nobody could move, freeze or destroy locked value through keys or stamps, with real devnet claims and 9,000 fuzzed schedules. Look-alike keys open nothing in the contract or on the site.
- **The code that runs:** the reproducible build from a fresh clone and an empty cache gives `0e9ebff7…`, on mainnet and devnet. All 751 devnet vestings and the 3 on mainnet decode under version 4 with every invariant holding.
- **The protocol:** claims and cancels fit the hardened protocol's limits; 98 stamped keys in one claim, open since the fifth audit, simulated on devnet.
- **Signing:** the site builds three kinds of transaction and signs no message; receiver, value and data match the guide's words; the fee shown equals the Ledger's.
- **The site:** both live sites are their commit, 47 of 47 files byte for byte; every header on every answer; no HTML sink; no inline script; no frame.
- **Gates:** a fork's pull request reaches no secret; every action pinned by commit; no stale branch starts a job with secrets.

## Running the proofs

- Contract: `cargo test -p mvxvest` (the `audit6*` files); the Go VM tests need `sc-meta all build --path contracts/vesting` first.
- dApp: `cd dapp && pnpm test`.
- Owner's tools: `cd scripts && pnpm test`.
- CI, deploy and docs: `python3 scripts/ci/audit6_*_test.py`, `node scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs`.
- Signed releases: `node --test scripts/release/tests/*.test.mjs`.
