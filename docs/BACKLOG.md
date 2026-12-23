# Backlog

Agreed work not done yet, roughly in order. The launch plan comes first; see [DECISIONS.md](DECISIONS.md) #7 and [MAINNET.md](MAINNET.md).

## Launch plan

1. ~~**In-house mainnet test.**~~ Done and passed on 13 Oct 2026; see [MAINNET.md](MAINNET.md#milestone-4-the-in-house-test-13-october-2026).
2. ~~**Big audit by Claude Fable 5.1 at max effort.**~~ Done on 13 Oct 2026 ([report](reviews/2026-10-13-fable-audit.md)); a second round covered version 2 on 14 Oct 2026 ([report](reviews/2026-10-14-fable-audit-v2.md)). Every finding was proven (by a test where one fits), then fixed or accepted as each report records.
3. ~~**Public launch:** remove the beta password from mvxvest.io.~~ Done on 13 Oct 2026, after the big audit's dApp fixes.
4. ~~**The contract upgrade:**~~ Version 2 is live since 14 Oct 2026, audited twice and voted by the multisig. It brought the fees (0.1% + 0.1 EGLD), C1 and RT3; see [MAINNET.md](MAINNET.md#version-2-14-october-2026).
5. ~~**Make the repo public.**~~ Done on 14 Oct 2026 (Sebastian), before the announcement.
6. **One or two more large adversarial audit rounds**, then the **official announcement** on FOXSY's channels. A third round covered what changed after the second, on 14 Oct 2026 ([report](reviews/2026-10-14-fable-audit-3.md)). The fourth covered the whole system again on 20 and 21 Oct 2026 ([report](reviews/2026-10-21-fable-audit-4.md)), the fifth on 1 Nov 2026 ([report](reviews/2026-11-01-fable-audit-5.md)) and the sixth on 5 Dec 2026 ([report](reviews/2026-12-05-fable-audit-6.md)); their open items are below. The first signed release, v0.1.0, was published on 6 Dec 2026. The second, v0.2.0, added signing in with MetaMask on 7 Dec 2026 and v0.2.1 followed the same day. v0.2.2, on 9 Dec 2026, says in the guide that MetaMask works with a guarded account; it was the first release uploaded through mvxvest's own server account. v0.2.3, on 21 Dec 2026, fixed what the eighth audit found and v0.2.4 followed on 22 Dec with its follow-up's fixes. v0.2.5, on 23 Dec 2026, raised the packages of the security advisories published on 22 and 23 Dec. The same day v0.2.6 let both sites accept contract version 5 before the owners' vote; v0.2.7 drops version 4 after it. The newest release is on [GitHub](https://github.com/foxsyai/mvxvest/releases); [RELEASING.md](RELEASING.md) says how to check that the sites serve it. The announcement is next.
7. ~~**New pictures for How it works**~~ Done on 14 Oct 2026 (all 22), taken with a fresh devnet-only wallet (`WALLET=erd1... node dapp/scripts/capture/guide.mjs`), so no picture shows a wallet with a history (third audit, O1). This also retakes the pictures that still show the old wording (W5). Needs Sebastian's xPortal for the four approvals.

8. ~~**Agent review and CI as merge gates, on mvxvest and mvxsafe**~~ (Sebastian, 14 Oct 2026). Live on both repositories since 15 Oct 2026. Ported from foxsyai/foxleague-agent's setup:
   - CI and a Claude Code review (Claude Fable 5.2 at high effort; Claude Opus 5.6 at extra-high effort when Fable reaches no model) start only when a maintainer adds the label `merge-check`, so nobody can spend the review's tokens by opening pull requests. CI minutes need the repository's setting "Require approval for all external contributors" as well: a pull request that changes `ci.yml` or adds a workflow runs its own copy as soon as it is opened;
   - the reviewer's settings, verdict script and workspace gate come from main; it only reads and comments; a pull request that changes CI or the review is checked by hand;
   - a small GitHub App posts the `ci` and `review` results; a ruleset makes main require a pull request with one approval and both results, admins may bypass; no force push or deletion for anyone;
   - the reviewer's prompt is written for each project (the vesting contract and its money paths; the multisig and signing).
   Sebastian sets `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN_BACKUP` on both repos and installs the checks App. mvxvest first, then mvxsafe through a pull request, coordinated with its agent. Brought in line with mvxsafe's on 7 Dec 2026 (next section).

## The pull request flow as mvxsafe's (7 Dec 2026)

The owner takes mvxsafe's flow as the standard for FOXSY's public repositories.

- ~~**The review workflow**~~ Done: Claude Fable 5.2 at high effort on the main token reviews first, then Fable on the backup token, then Claude Opus 5.6 at extra-high effort on the main token, last Opus on the backup token (the owner's choice of 22 Dec 2026, mvxsafe's #60; before it Opus on the main token came second; Opus 5.6 took the place of 5.5 on 23 Dec 2026). A run starts only when the one before it provably got no answer from its own model; the status names the run that gave the verdict. Also as in mvxsafe: what Bun and npm would load is removed from the root before the review (REV-2), the hand check covers what the review takes from main in any folder (REV-4), what people wrote is quoted in the discussion the reviewer reads (FIN-OPS-04), every file but known binary kinds is diffed as text (INSTALL-21) and a fork's pull request can be reviewed (REV-9). `scripts/ci/review_workflow_test.py` runs those steps.
- ~~**The review tokens and the fallback**~~ Done on 22 Dec 2026: the review job runs in the environment `review`, which only main may use, as mvxsafe's does since 21 Dec 2026 (X-f8441267db): repository secrets are handed to a workflow on any branch, so anyone who can push a branch could have read the tokens. The tokens are set there (`gh secret set CLAUDE_CODE_OAUTH_TOKEN --env review`) and no repository secret keeps their names, since the job reads both. The check after each run now asks whether the model the run's record names wrote anything (mvxsafe's #59, which replaced #53's first form): on 22 Dec 2026 a small call Claude Code makes on another model first hid two refusals of Fable on #52, so neither Opus nor the backup token reviewed it. `scripts/ci/review_workflow_test.py` runs both.
- ~~**The merge rules**~~ Changed on 7 Dec 2026 at the owner's request: `mvxvest/ci` on an up-to-date branch with no bypass for anyone ("main: tests pass on an up-to-date branch (no bypass)"); the pull request, one approval and `mvxvest/review` on an up-to-date branch, admins may bypass ("main: pull request, approval and review (admins may bypass)"). Only admins create, move or delete a release tag (`v*`, `contract-v*`).
- ~~**The daily dependency audit**~~ Started once by hand on 7 Dec 2026: passed, no high advisory. Besides `uuid` (sixth audit, below) it reports two moderate `minimatch` advisories inside `@stencil/react-output-target`; only that package's build part uses `minimatch` and `sdk-dapp-ui` imports its runtime alone, so the site is not affected.
- ~~**A rehearsal with a real fork:**~~ Done on 7 Dec 2026 (#33): a pull request from an account outside the organisation, labelled `merge-check`. The checks App posted both `mvxvest/ci` and `mvxvest/review`, the review said PASS (Fable 5.2 at high effort on the main token, the first run of the new chain) and the checkout took the fork's merge ref. Closed unmerged; the fork is deleted.
- ~~**The Go VM scenario runner in CI:**~~ Fixed on 7 Dec 2026. `sc-meta install mx-scenario-go` asked GitHub's API for the newest release with no token, so the contract job failed at random on the runner's rate limit and was run again by hand; it also ran whatever release was newest. CI now downloads v5.1.0's zip from the release page, checks its sha256 and unpacks it where sc-meta put it (`scripts/ci/scenario_runner_install_test.py`). README.md installs the same release with `--tag v5.1.0`.

## From the MetaMask change (7 Dec 2026)

- ~~**MetaMask with a guarded account:**~~ Works, tried on devnet on 8 and 9 Dec 2026. A guarded account claimed three times, each signed once in MetaMask and co-signed by its guardian. After MetaMask signs, the MultiversX web wallet opens in a new window for the code from the authenticator app; it needs no sign-in of its own (tried signed out). When the browser blocks that window, sdk-dapp offers to continue to it. With a guardian set but not yet active, a claim needed no code. The guide says so.
- ~~**The key's picture in sdk-dapp's sign window:**~~ Fixed for v0.2.1. For a Ledger and for MetaMask, sdk-dapp's own window loads the key's picture from where the API serves it: `media.multiversx.com` (`devnet-media.multiversx.com` on devnet). The content policy's `img-src` allowed neither, so the picture stayed blank. Each site's policy now names its own network's media host (`key_picture_img_policy.test.ts`). The nginx file is applied on the server before the deploys, like any other.
- ~~**`scripts/src/tester.ts` pays no token fee.**~~ Fixed on 7 Dec 2026, with `flow.ts` and `gas.ts`, which had the same fault: each pays the total plus `tokenFeeOf(total, getTokenFee)` and the EGLD fee, as `dapp/src/vesting/client.ts` does. A devnet run of `tester.ts` (vestings 758 to 761) passed every step; devnet accepts the payments of the other two in simulation and refused the old ones. A test now reads every script that builds `create` by hand.

## From the eighth audit

- ~~**The fixes**~~ Done on 21 Dec 2026 (#45 to #47) and live as v0.2.3: [advisory GHSA-rhw3-h3wr-rvrg](https://github.com/foxsyai/mvxvest/security/advisories/GHSA-rhw3-h3wr-rvrg). Whoever cloned before then runs `bash scripts/install-hook.sh` once in each clone.
- ~~**The points the audit could not confirm**~~ Checked on 21 Dec 2026:
  - the devnet key writing the mainnet site through a link: closed since 8 Dec 2026, when both keys were bound with `rrsync -munge`, which turns a link an upload brings into one that leads nowhere;
  - a refused payout pushed off the notice and the wallet's answer compared after signing: both held, fixed in #48;
  - a bare `*` or `**` as the Grep glob in the review gate: no change, since a Grep with no glob recurses the same way and `.git` stays out through Claude Code's own exclusions and its deny of `.git`;
  - the inline comment tool's arguments: no change, since the pinned action (v1.0.248) takes the repository and the pull request from the job, never from them. Check again when its pin moves;
  - the nginx file's CI test, `nginx.js` and `configFacts`: fixed. The CI test reads the file without its comments and each location to its own closing brace, `nginx.js` refuses any directive it does not read and `configFacts` reads the code without its comments and refuses a fact given twice.
- ~~**The plain `./deploy.sh`**, the incident path of [RELEASING.md](RELEASING.md#incidents)~~ Done on 22 Dec 2026: it tests and builds in the release's sandbox, on a fresh clone of the commit, so the packages' code no longer runs where the deploy key is.
- ~~**What the wallet holds while it signs**~~ Done on 22 Dec 2026: `send()` notes the nonce when sdk-dapp sets it, before the wallet has the transaction, and checks and posts copies of the answer taken when the wallet returns.
- ~~**The smaller points**~~ Done on 22 Dec 2026:
  - a later page of refused payouts is never older than the one before it;
  - Sign looks at the age of the payout check when it is pressed;
  - the owners' tool finds a payout pending as a transfer-execute too, and says of an action it cannot decode that it is unread;
  - a token chosen from the list of more tokens is said to be unverified, and the Token page is read again while open (past 500 vestings, its deficit and its issuer's powers only);
  - the server opens as a page only the document and the SVGs the site ships, by name: a page added at a new address is not found;
  - `configFacts` reads the config as the plain list it is and refuses what it does not know (a decoy in a string or in a function's scope passed), `deploy.sh` and CI read the same facts, and `nginx.js` refuses a location that answers with anything but the site's files, and a file type it does not know;
  - CI compares both lockfiles with the base commit and refuses a package that goes back to an older version, one that is given an older version of what it uses, or another integrity for the same version; an honest downgrade takes a line with its reason in `scripts/ci/lockfile_downgrades.txt`, in the same pull request;
  - an action that hangs (`uses:`) fails the daily checks by itself, the nginx image has a second source, and the sandbox's test cleans up when interrupted.
- **What stays, and why:**
  - `again` and `unread` in the owners' tool are the signer's word, and `sign` only warns when earlier payouts cannot be read (`propose` and `perform` refuse): a signature alone sends nothing;
  - a package that is new to a lockfile may bring in, or use, an old version: `pnpm audit` in CI and in `deploy.sh` says when it is a known bad one;
  - an action that hangs only while GitHub cleans up after it, past the limits of its steps, is cancelled without an issue: the checks run again the next day;
  - new pnpm settings must be added to the lockfile gate's list by hand: until then it refuses them;
  - the sandbox needs a Linux that lets an ordinary user create namespaces. Elsewhere a release cannot be built and a plain deploy needs `UNSANDBOXED=<commit>`;
  - `send()` notes the nonce where sdk-dapp 5.7 sets it, on the transaction objects before it asks the wallet: look again with the sdk-dapp 5.8 upgrade, with its tests;
  - CI builds the plain deploy's sandbox with stand-ins for the tests and Vite: the real ones run in it only in a real `./deploy.sh`;
  - a tool started by a shell file under `/usr` that runs a script elsewhere is not followed: the sandbox cannot start it and the build stops, so a plain deploy then needs `UNSANDBOXED=<commit>`;
  - `nginx.js` reads the types the nginx file gives and its 404 for pages, but does not itself ask that only the document and the named SVGs open as pages: the CI test with the real nginx does and `verify.mjs` asks the live sites for a page no release holds.

## From the sixth audit

- ~~**Version 5**~~ (A6-FND-02, Sebastian's choice of 23 Dec 2026): `create` and each entry of `createBatch` refuse a total of more than 100 bytes, which no single transfer can pay out ([CONTRACT_SPEC.md](CONTRACT_SPEC.md) section 5, [DECISIONS.md](DECISIONS.md) #12). Built, tested and audited on 23 Dec 2026 ([the audit](reviews/2026-12-23-fable-audit-v5.md)), code hash `4271ff12…6a70` ([CHANGELOG.md](../CHANGELOG.md)). Rehearsed the same day through the devnet multisig, where the contract took a total of 2^800 units under version 4 and refused it under version 5 ([DEPLOY.md](DEPLOY.md#version-5-rehearsed-on-devnet-23-dec-2026)). Live on mainnet since the same day by the owners' vote ([MAINNET.md](MAINNET.md#version-5-23-december-2026)); release v0.2.7 of the site lists its hash alone.
- ~~**The web server's accounts**~~ (A6-OPS-01) Done on 8 Dec 2026: the shared account that deploys the server's other sites can no longer write mvxvest's folders. mvxvest uploads as an account of its own, with one key per site that can only use rsync on that site's folder ([report](reviews/2026-12-05-fable-audit-6.md), [RELEASING.md](RELEASING.md) step 6). The certificate challenge followed the same day: it is answered from `/srv/mvxvest/acme`, which only root can write, as mvxsafe's.
- ~~**The repository's website**~~ (A6-FRK-10) Done on 7 Dec 2026: the About box names https://mvxvest.io.
- **The registries** (A6-FRK-11): registering the contract and both key collections in MultiversX's assets registry would show their name and logo in wallets and the explorer. Not wanted for now (owner, 7 Dec 2026): the site already tells holders to check a key by its full identifier.
- **The owners' note of the release key** (optional): the board votes the key's fingerprint on chain with `release.mjs anchor`, then the checker reads it from there ([RELEASING.md](RELEASING.md)). Until then it says "not anchored on chain yet". Not now (owner, 7 Dec 2026).
- **A moderate advisory in what ships:** `uuid` below 11.1.1 inside `@multiversx/sdk-core` 15. The advisory is about v3, v5 and v6 with a buffer; sdk-core calls only `v4({ random })`, so the site is not affected. sdk-core 16 drops `uuid`: the scripts moved to 16.1.0 on 7 Dec 2026 with everything they build and sign proven unchanged (`scripts/src/sdk_core_16.test.ts`). The site waits until `@multiversx/sdk-dapp` and `@multiversx/sdk-dapp-utils` accept sdk-core 16 (their latest, 5.7.3 and 3.1.0, take 14 or 15 only); then it moves the same way.
- ~~**pnpm's store left in /tmp:**~~ Not reproduced on 8 Dec 2026. Since 5 Dec 2026 `release.mjs build` gives every install the repository's own store (`pnpm store path` in `dapp/`), wherever its folder is. Two rebuilds of v0.2.1 (one with every test), the release tests and both deploy harnesses left no `/tmp/.pnpm-store`.

## From the fifth audit

- ~~**The upgrade to version 4**~~ (RT-1, PROTO-1, KEYS-1): live on mainnet since 1 Nov 2026, voted by the owners (MAINNET.md).
- ~~**Look at xPortal and a Ledger once**~~: done on 2 Nov 2026, a claim on devnet with each. xPortal shows your own address, the key and the fee, no data. A Ledger Flex shows your own address, 0 EGLD, the fee and the data's first 93 characters: on a claim that is the contract's first 40 hexadecimal characters, then "...". A Nano S Plus or a Nano X shows 45 characters of the data by the MultiversX app's source: its limit of 64 counts the data in base64, with "..." over the last four (sixth audit, A6-SGN-01; the earlier figure of 64 characters was wrong). A claim of one key ends there before the key's number; several keys and a token's vesting end 4 characters after the 20 every contract shares. That is read from the source, not seen on a Nano: a devnet claim on one must read `ESDTNFTTransfer@564553544b45592d386632313763@...`. The site's address is the check for xPortal. The data reads @01@ and then the contract for one key (after MultiESDTNFTTransfer@ for several); the key's number never starts with 00, so a copy of the site cannot pad it with zeros to choose how much of the contract shows. On any Ledger but a Nano S Plus or a Nano X a claim must show at least the 16 characters after 00000000000000000500; if not, the reader does not sign. A cancel that shows fewer is not signed either (A6-SGN-04). Only on those two Nanos is the site's address the check, for one key, several keys and a token's vesting alike (`ledger_check_guide_device_view.test.tsx`).
- ~~**Guide pictures**~~ Pictures 1 to 4 and 22 retaken on 1 Nov 2026 with the new wording. Pictures 5 to 21 are still true and were left.
- ~~**Tag each release**~~ Done on 1 Nov 2026: `contract-v3` and `contract-v4`.
- ~~**Dependabot security updates**~~ On since 1 Nov 2026.
- ~~**Two factor requirement for the organisation**~~ On since 1 Nov 2026. Requiring secure methods only waits for one collaborator to leave SMS.

## From the fourth audit

- ~~**Contract version 3**~~ (SCK-1, SCK-2, SCM-1): live on mainnet since 22 Oct 2026, audited by three reviewers and rehearsed on devnet; see [MAINNET.md](MAINNET.md#version-3-22-october-2026).
- ~~**The first stamp on mainnet**~~ (version 3 runbook, step 7): done on 22 Oct 2026, vesting #3 (MAINNET.md).
- **Owner decisions** (the report's last section), taken by Sebastian on 21 Oct 2026: the merge rules stay as they are, merging with the admin bypass (since 7 Dec 2026 CI must pass for everyone, see above); no HSTS preload. ~~DNS for mvxvest.io~~: SPF `-all` and DMARC `p=reject` are set for mvxvest.io and mvxsafe.io (checked 2 Nov 2026). DigitalOcean's panel refuses the null MX and the server takes no mail on port 25, so that record is left out.
- ~~**Require actions pinned to a full-length commit SHA**~~: turned on for the repository on 21 Oct 2026, once the CI change was on main.
- **Renew `dapp/public/.well-known/security.txt`** before its `Expires` (1 July 2027).
- ~~**Guide pictures** that show a vesting card or page predate the "cancelable" mark, the quoted labels and the claim keys' new names.~~ All 22 retaken with version 3 on 23 Oct 2026.
- ~~**`pnpm typecheck` in `scripts/`**~~ passes since 23 Oct 2026: the devnet helpers' `.ts` imports are allowed and every file uses the scripts' one copy of sdk-core.

## Product

- ~~**A detailed "How it works" with real screenshots.**~~ Live since 14 Oct 2026: 22 pictures, eleven steps and "Worth knowing" at https://mvxvest.io/guide.
  - To retake the pictures after an interface change, run `node dapp/scripts/capture/guide.mjs` (`ONLY=` and `FROM=` select pictures). The script fills every form itself and never signs; a person connects a devnet wallet and approves four times.
  - Then run `dapp/scripts/capture/to-web.sh`. Then `node dapp/scripts/make-beneficiary-pdf.mjs` rebuilds the guide for beneficiaries (`dapp/public/mvxvest-for-beneficiaries.pdf`, from `dapp/docs/beneficiary-guide.html`), which crops the same pictures.
- ~~**Say what was received.**~~ Done on 14 Oct 2026: after a claim, a Claim all or a cancel, the panel says what was received, returned or stays claimable, read from the contract's events once the result is final.
- ~~**Warn before leaving Create.**~~ Done: leaving Create with transactions half done asks first, for in-app links as well as a browser close or reload.

## mvxsafe (Sebastian's multisig app, separate repo)

- ~~**Contract-call and upgrade proposals**~~ (`proposeAsyncCall`, `proposeSCUpgradeFromSource`): live on mvxsafe.io since 14 Oct 2026. The board used them for version 2's upgrade and the fee votes. The brief was [handoff/mvxsafe-upgrade-and-calls.md](handoff/mvxsafe-upgrade-and-calls.md); [scripts/src/multisig.ts](../scripts/src/multisig.ts) builds the same transactions.
- ~~**Add `devnet.mvxsafe.io` to the allowlist of mvxsafe's Reown project.**~~ Done: on 14 Oct 2026 Reown listed `mvxsafe.io` and `devnet.mvxsafe.io` as the project's allowed origins.
