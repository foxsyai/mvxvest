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
- **Version 4** since 1 Nov 2026: each token and the returned keys leave a
  claim in separate transfers, so a token that cannot reach a wallet comes back
  alone. A claim key's name shows what has been claimed and whether it can be
  cancelled (since version 3).
- **Audited five times** by Claude Fable 5.1, in adversarial reviews:
  [first audit](docs/reviews/2026-10-13-fable-audit.md),
  [second audit](docs/reviews/2026-10-14-fable-audit-v2.md),
  [third audit](docs/reviews/2026-10-14-fable-audit-3.md) (what changed after the second),
  [fourth audit](docs/reviews/2026-10-21-fable-audit-4.md) (the whole system again),
  [fifth audit](docs/reviews/2026-11-01-fable-audit-5.md) (everything, before the announcement).
- **Not yet announced.** The source has been public since 14 Oct 2026.
- **Security:** report vulnerabilities privately, as [SECURITY.md](SECURITY.md)
  describes.

The brief is in
[docs/BRIEF.md](docs/BRIEF.md); the mainnet record in
[docs/MAINNET.md](docs/MAINNET.md); deploying in [docs/DEPLOY.md](docs/DEPLOY.md);
costs in [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md).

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
  set the fees on new vestings (a share of each vesting in its own token, capped at 2% and sent to the multisig, plus a flat EGLD fee per vesting, capped at 1 EGLD), pause creation (never claims or cancels), collect fees and return keys or funds that bounced back. In the code as it stands it can never move locked funds. The contract is upgradeable by the multisig: an upgrade replaces the code.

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
sc-meta install mx-scenario-go   # once: the Go VM runner some tests use
cargo test -p mvxvest        # unit, property, blackbox and Go VM tests
cargo clippy -p mvxvest --all-targets -- -D warnings
```

[docs/TESTS.md](docs/TESTS.md) maps every rule of the brief to the tests that
check it.

What gets deployed is the reproducible build, made in the pinned Docker image
so anyone can rebuild it and compare the code hash with the one on chain:

```sh
sc-meta reproducible-build build --docker-image multiversx/sdk-rust-contract-builder@sha256:879be3d1a7f7f51ac5ff807b15f1d75498d86ed25f54c61650fd616e80bae963 \
  --project . --contract mvxvest --no-docker-interactive --no-docker-tty --overwrite
cat output-docker/mvxvest/mvxvest.codehash.txt
```

The image is named by its digest (it is version v12.0.0): a tag can be moved and a moved tag would give every signer the same other bytes.

## Keys and secrets

Never commit keys, PEM files, mnemonics or `.env` files. Devnet keys live in
`~/.config/mvxvest/devnet/` (outside the repo, mode 600). Mainnet actions go
through the multisig (mvxsafe), never through a key on a laptop. After cloning,
enable the hook that refuses staged secrets:

```sh
git config core.hooksPath .githooks
```

CI also scans the history with gitleaks, on main and on every merge candidate.

## Credits

- **Pulsar Money** ran vesting on MultiversX before mvxvest with its "Smart Transfers" and showed the
  ideas mvxvest keeps: the right to claim as a token its holder can move, a separate right to cancel,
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
