<!-- Thank you. Read CONTRIBUTING.md first. Never paste recovery words, keys, PEM files or passwords. A security hole goes to SECURITY.md, not here. -->

## What it changes

<!-- One subject. What a creator, a holder or a visitor sees differently, in plain words. For the contract: what changes for the money. -->

## How it is proven

<!-- The test that fails without this change and passes with it. Anything you checked by hand (devnet transactions welcome). -->

- [ ] Contract: `cargo fmt --all --check`, `cargo clippy -p mvxvest --all-targets -- -D warnings` and `cargo test -p mvxvest` pass
- [ ] Site: `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build-devnet` pass in `dapp/`
- [ ] No new host, script or tracker
