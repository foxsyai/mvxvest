# Contributing to mvxvest

Thank you for helping. mvxvest holds other people's vested tokens, so a change is judged first by what it
could do to the money in the contract and to what a creator or a holder reads before they sign. Everything
else comes after.

## Before you start

- **A security hole?** Never in an issue or a pull request: report it privately, as
  [SECURITY.md](SECURITY.md) explains.
- **A bug or an idea?** Open an [issue](https://github.com/foxsyai/mvxvest/issues/new/choose) first for
  anything larger than a small fix, so we can agree on the approach before you spend time on it.
- **Never paste** recovery words, a private key, a PEM or keystore file, a password or a wallet's
  sign-in token into an issue, a pull request or a test. Addresses and transaction hashes are public and
  fine.
- **Running your own copy?** Read [Running your own copy](README.md#running-your-own-copy) first: a fork
  deploys its own contract, with its own owner, keys and fees.

## Working on it

The contract needs Rust (pinned in `rust-toolchain.toml`) and `sc-meta` 0.66.2; the site and the
scripts need Node 22 or later and pnpm. The [README](README.md#build-and-test) has the commands. Devnet
xEGLD for trying things comes from the [devnet wallet's faucet](https://devnet-wallet.multiversx.com).

```bash
bash scripts/install-hook.sh   # refuses staged secrets
cd dapp && pnpm install && pnpm start-devnet
```

Turn the hook on in every clone: it is off by default and it is the only thing on your machine that
stops a wallet file (a PEM, a keystore) from being committed.

The dev server answers your own machine only, at `https://localhost:3000`. To reach it from another
device (a phone on your network) or from outside a container, VM or WSL, start it with
`pnpm start-devnet --host` and stop it when you are done: anyone on that network can read the source
it serves.

Before you push, run what CI runs for the parts you changed:

```bash
# contract
cargo fmt --all --check
(cd contracts/vesting && sc-meta all build && sc-meta all proxy)
cargo clippy -p mvxvest --all-targets -- -D warnings
cargo test -p mvxvest

# site
cd dapp && pnpm lint && pnpm typecheck && pnpm test && pnpm build-devnet

# scripts
cd scripts && pnpm -s typecheck && pnpm test
```

## What a pull request needs

- **One subject.** A fix, a feature or a cleanup, not all three.
- **A test that fails without your change and passes with it**, for every fix. For the contract: a Rust
  test and a Go VM scenario where the protocol matters. For the site: tests of what it shows and of the
  transaction it builds, byte for byte.
- **The books stay exact.** Every unit that enters the contract leaves only to a claim key's holder as
  it vests, to a cancel key's holder on a cancel or as fees. A change that touches money comes with a
  test that checks the totals.
- **Words people understand.** Anything on a page is read by someone about to sign for real money: plain
  sentences, no jargon and never less than the transaction does.
- **No new host, script or tracker.** The site's content policy allows MultiversX's own hosts and
  WalletConnect and nothing else.

A change to the contract reaches mainnet only through an upgrade voted by the owners' multisig, from a
reproducible build anyone can check ([docs/DEPLOY.md](docs/DEPLOY.md)).

## How it is merged

Opening or updating a pull request starts nothing on its own. When it is a candidate to merge, a
maintainer adds the label `merge-check`. That starts two checks, which must both pass:

- **CI** (`mvxvest/ci`): the contract's build, tests and reproducible build; the site's lint, types,
  tests and build; a secret scan.
- **An AI review** (`mvxvest/review`): Claude Code reads the change, comments on what it finds and gives
  a verdict. A blocking finding keeps the pull request from merging.

CI for a pull request from a fork may also wait until a maintainer approves the run.

A maintainer then reads it and merges. After a new commit, the label is removed and added again, since
GitHub starts the checks only when a label is added. A change to what judges a pull request is checked by
hand, since the checks cannot judge themselves: `.github/`, `scripts/ci/`, the secret scan's settings
(`.gitleaks.toml`, `.gitleaksignore`), the files that steer the AI review (`CLAUDE.md`,
`CLAUDE.local.md`, `AGENTS.md`, `.claude/`, `.claude-plugin/` and `.mcp.json` in any folder; `.npmrc`,
`bunfig.toml` and `.env` files at the root; `.claude.json`, `.ripgreprc`, `.gitmodules` and `.husky/`)
and the signed releases' tools and key (`scripts/release/`, `release-key.pub`).

## Licence

mvxvest is licensed GPL-3.0-only (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). By opening a pull
request you agree that your contribution is licensed the same way.
