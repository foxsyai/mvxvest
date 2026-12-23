# mvxvest

Token vesting on MultiversX, on chain and claimable.

A project locks EGLD or any fungible ESDT in a vesting for its team, investors
or community. Each beneficiary receives an NFT, the **claim key**: whoever holds
it claims what has vested, so the position can move to a new wallet, a multisig
or a buyer. A cancelable vesting also gives its creator a **cancel key**:
sending it back stops the vesting, refunds what has not vested and leaves what
has vested claimable. Anyone can read every vesting without signing anything.

Status:
- **Live on mainnet** since 12 Oct 2026, at [mvxvest.io](https://mvxvest.io).
  The contract is `erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu`,
  owned by a 2-of-3 mvxsafe multisig.
- **Version 5** since 23 Dec 2026: a vesting too large for any transfer to pay
  out is refused when it is created. Each token and the returned keys leave a
  claim in separate transfers, so a token that cannot reach a wallet comes back
  alone (since version 4). A claim key's name shows what has been claimed and
  whether it can be cancelled (since version 3).
- **Audited eight times** by Claude, an AI model, in adversarial reviews:
  [first audit](docs/reviews/2026-10-13-fable-audit.md),
  [second audit](docs/reviews/2026-10-14-fable-audit-v2.md),
  [third audit](docs/reviews/2026-10-14-fable-audit-3.md) (what changed after the second),
  [fourth audit](docs/reviews/2026-10-21-fable-audit-4.md) (the whole system again),
  [fifth audit](docs/reviews/2026-11-01-fable-audit-5.md) (everything, before the announcement),
  [sixth audit](docs/reviews/2026-12-05-fable-audit-6.md) (theft, copies and forks, before the announcement),
  [seventh audit](https://github.com/foxsyai/mvxvest/pull/25) (signing in with MetaMask),
  [eighth audit](https://github.com/foxsyai/mvxvest/security/advisories/GHSA-rhw3-h3wr-rvrg) (the source of v0.2.2).
  Contract version 5 also had [an audit of its own](docs/reviews/2026-12-23-fable-audit-v5.md).
- **Not yet announced.** The source has been public since 14 Oct 2026.
- **Security:** report vulnerabilities privately, as [SECURITY.md](SECURITY.md)
  describes.

The brief is in
[docs/BRIEF.md](docs/BRIEF.md); the mainnet record in
[docs/MAINNET.md](docs/MAINNET.md); deploying in [docs/DEPLOY.md](docs/DEPLOY.md);
costs in [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md); signed releases of the site in
[docs/RELEASING.md](docs/RELEASING.md).

## Repository

| Path | What |
|---|---|
| [contracts/vesting/](contracts/vesting/) | The contract (Rust, `multiversx-sc` 0.66.2) and its tests |
| [scripts/](scripts/) | Deploy and interaction scripts for devnet, testnet and mainnet |
| [docs/](docs/) | Brief, contract spec, decisions, test map, measurements |
| [dapp/](dapp/) | The web app, live at https://mvxvest.io (devnet build at https://devnet.mvxvest.io) |

## The contract in one page

- **Schedules:** a cliff (a time and an optional amount unlocked at it), then
  the rest released linearly per second, in equal steps every N seconds or as
  an explicit list of up to 120 tranches. Integer maths, rounding down, exact at
  the end. A start in the past is allowed (its vested part is claimable at
  once). [docs/CONTRACT_SPEC.md](docs/CONTRACT_SPEC.md) has the exact rules.
- **Keys:** one claim key per vesting, one cancel key per cancelable vesting.
  Both keep the same nonce for life; the contract finds the vesting from the
  nonce and never trusts NFT attributes.
- **Endpoints:** `create`, `createBatch` (up to 49 per transaction, 32 when cancelable), `claim`
  (one or many keys), `cancel` (one or many keys).
- **Owner (a multisig):** issue the key collections, set how new keys look,
  turn off the stamp of claim keys (it changes what a key shows, never what it pays),
  set the fees on new vestings (a share of each vesting in its own token, capped at 2% and sent to the multisig, plus a flat EGLD fee per vesting, capped at 1 EGLD), pause creation (never claims or cancels), collect fees and send on keys or funds that bounced back. In the code as it stands it can never move locked funds, with one exception: a claim key that bounced back goes to the address the multisig votes; that key claims the rest of its vesting. This is the one case in which a vesting can be redirected ([docs/DEPLOY.md](docs/DEPLOY.md#incident-runbook) says how the recipient is chosen). The contract is upgradeable by the multisig: an upgrade replaces the code.

## Build and test

Needs Rust (the toolchain is pinned in `rust-toolchain.toml`) and
`sc-meta` 0.66.2:

```sh
cargo install multiversx-sc-meta --version 0.66.2 --locked
```

If the install fails with `COMPILER BUG DETECTED` (the system `cc` is GCC 9),
prefix the commands with `CC=gcc-13 CXX=g++-13`.

```sh
cd contracts/vesting
sc-meta all build            # output/mvxvest.wasm, .abi.json, .mxsc.json
sc-meta all proxy            # regenerates src/proxy.rs after an interface change
cd ../..
sc-meta install mx-scenario-go --tag v5.1.0   # once: the Go VM runner some tests use, the release CI pins
cargo test -p mvxvest        # unit, property, blackbox and Go VM tests
cargo clippy -p mvxvest --all-targets -- -D warnings
```

[docs/TESTS.md](docs/TESTS.md) maps every rule of the brief to the tests that
check it.

What gets deployed is the reproducible build, made in the pinned Docker image
so anyone can rebuild it and compare the code hash with the one on chain:

```sh
rm -rf /tmp/multiversx_sc_meta_builder
sc-meta reproducible-build build --docker-image multiversx/sdk-rust-contract-builder@sha256:879be3d1a7f7f51ac5ff807b15f1d75498d86ed25f54c61650fd616e80bae963 \
  --project . --contract mvxvest --no-docker-interactive --no-docker-tty --overwrite
cat output-docker/mvxvest/mvxvest.codehash.txt
rm -rf /tmp/multiversx_sc_meta_builder
```

The image is named by its digest (it is version v12.0.0): a tag can be moved and a moved tag would give every signer the same other bytes. The folder `/tmp/multiversx_sc_meta_builder` is shared by every build with this tool on the machine, so another project's build can change what this one compiles: it is removed before and after ([docs/DEPLOY.md](docs/DEPLOY.md#1-build)).

## Checking the site

Each release of the two sites is signed: `release.json` lists every file of both sites, the headers each
host sends and the contract, signed with FOXSY's release key:

```
SHA256:7495 86b5 53e1 20e4 b277 c639 fb86 0c62 688a e559 d5fb 9141 d68a 4816 1707 d05e
```

With Node 22 and this repository, nothing installed, `node scripts/release/verify.mjs` checks that both
sites serve the newest release and that the chain agrees with it. It exits 0 when they do, 1 when
something differs and 2 when something could not be checked; until the first release is published it
exits 2. [docs/RELEASING.md](docs/RELEASING.md) says what it checks, what it cannot see and how a release
is made.

## Keys and secrets

Never commit keys, PEM files, mnemonics or `.env` files. Devnet keys live in
`~/.config/mvxvest/devnet/` (outside the repo, mode 600). On mainnet a
single-purpose deployer key did the one-time deploy and setup of 12 Oct 2026
and handed the contract to the multisig; that key was deleted the same day
([docs/MAINNET.md](docs/MAINNET.md)). Every
later mainnet action goes through the multisig (mvxsafe), never through a key
on a laptop. After cloning, enable the hook that refuses staged secrets:

```sh
bash scripts/install-hook.sh
```

It copies the hook into `.git/hooks`. A clone made before this script has `core.hooksPath` set to the
versioned folder, which lets a branch you only check out run its own hooks: run the script there too, from
`main`, before you check out anyone's branch.

CI also scans the history with gitleaks, on main and on every merge candidate.

## Running your own copy

A copy is welcome under the licence. It is its own service: its own contract holding its users' money, its
own owner, keys and fees. The audits in [docs/reviews/](docs/reviews/) cover this repository and the
original deployment only; they say nothing about a copy's settings, keys or server.

**What your users depend on:**
- **The deploying wallet owns the contract until the hand-over,** and the contract is upgradeable: until
  then that one key can replace the code and with it move everything locked. `scripts/src/mainnet.ts`
  keeps creation paused, hands the contract to a multisig (`handover`) and only then does the multisig
  open creation by a vote ([docs/DEPLOY.md](docs/DEPLOY.md)).
- **Which multisig.** The owner tools speak the legacy mx-contracts-rs multisig, code hash
  `f5658529c51ccc2985e8b2977374c909417ed07efb92b1deaf800137f5c25861` (mvxsafe's `multisig.wasm`). Before
  the hand-over check its code hash on the explorer, its board and quorum (`getAllBoardMembers`,
  `getQuorum`) and that it is its own owner or not upgradeable: whoever owns an upgradeable multisig can
  replace its code whatever its board thinks. `mainnet.ts handover` refuses one that is upgradeable and
  not its own owner.
- **Fees and costs.** The owner sets the fees on new vestings, capped in the code at 2% of each vesting
  in its own token and at 1 EGLD per vesting. Issuing each key collection costs 0.05 EGLD.
- **The code.** Deploy only the reproducible build ([Build and test](#build-and-test)) and publish its
  code hash, so that your users can rebuild it and compare it with the code hash on chain.

**What to change, by name.** Each of these is the original's until you change it:

| What | Where |
|---|---|
| The contract | `contractAddress` in `dapp/src/config/config.mainnet.ts` and `config.devnet.ts`; `MAINNET_CONTRACT` in `scripts/src/lib.ts`, empty before your deploy, then your address |
| Its code hashes and key collections | `contractCodeHashes` and `keyCollections` in the same configs |
| The owner | `ownerMultisig`, `ownerQuorum`, `ownerSigners` and `ownerSignersDistinct` in the same configs |
| The site's address | `siteHost` in the same configs (every page warns when it is served from another address); `HOSTS` in `dapp/src/contentPolicy.ts` and your host's server block in `scripts/server/nginx-mvxvest.io.conf`, whose content policy the build copies into each page |
| Signing in with xPortal | `walletConnectV2ProjectId` in `dapp/src/config/sharedConfig.ts`: the original's WalletConnect project refuses any other site, so register your own |
| Where your users report a problem | `GITHUB_REPO_URL` in `dapp/src/config/sharedConfig.ts` (the footer and the "open an issue" of a refused payout) and `dapp/public/.well-known/security.txt` |
| The site's name | `dapp/index.html`, `dapp/src/chain/network.ts`, `dapp/src/components/shell/CodeCheck.tsx` and `dapp/src/pages/Guide.tsx` |
| The guide for beneficiaries | `dapp/docs/beneficiary-guide.html` and its PDF `dapp/public/mvxvest-for-beneficiaries.pdf`, which print the original's contract |
| The server | `REMOTE`, `REMOTE_DIR` and the devnet folder in `dapp/deploy.sh` |
| The collections' names and tickers | `scripts/src/mainnet.ts` and `scripts/src/setup.ts` |
| The key pictures | `dapp/public/nft`; the address they are served from in `scripts/src/mainnet.ts`, `scripts/src/setup.ts` and `scripts/src/display.ts` |

**The headers.** The build copies the Content-Security-Policy of your host's block in
`scripts/server/nginx-mvxvest.io.conf` into each page. The page also refuses to run inside another
site's frame. The rest comes only from the server: `frame-ancestors 'none'`, `X-Frame-Options: DENY`,
`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`,
`Strict-Transport-Security` and `Cache-Control: no-cache` for `/index.html` and `/version.txt`. On a static
host, send the same headers as the nginx file.

**Tell your copy apart:** another name, your own collection names and tickers (not `MvxVestClaimKey`,
`VESTKEY`, `MvxVestCancelKey` or `VESTCANCEL`), your own pictures and your own domain. The name, the marks,
the pictures and the tickers are reserved ([NOTICE](NOTICE)). A buyer tells keys apart by their collection,
so a copy that looks like the original puts its own users at risk too.

## Credits

- **Pulsar Money** ran vesting on MultiversX before mvxvest with its "Smart Transfers" and showed the
  ideas mvxvest keeps: the right to claim as a token its holder can move, a separate right to cancel
  and one contract for many vestings. Its contract
  ([github.com/javi4554/pulsar-contract](https://github.com/javi4554/pulsar-contract), GPL-3.0) was
  studied when mvxvest was designed. mvxvest's contract was written from scratch and shares no code with
  it. Where it differs on purpose: each key keeps its nonce for life; what changes (claimed, cancelled)
  is kept in the contract's storage, never in a key's attributes; schedules use exact integer maths and
  may start in the past; the fee is small, capped in the code and never taken from beneficiaries.
- **MultiversX** wrote the framework the contract compiles in
  ([mx-sdk-rs](https://github.com/multiversx/mx-sdk-rs)) and the template dApp the site's plumbing
  started from.

## Contributing

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how and what a change
needs. A security hole is reported privately, never in an issue: [SECURITY.md](SECURITY.md).

## Licence

GPL-3.0-only, the licence of the MultiversX framework the contract compiles in:
[LICENSE](LICENSE) and [NOTICE](NOTICE).
