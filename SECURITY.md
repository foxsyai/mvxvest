# Security

mvxvest holds other people's tokens, so a vulnerability report matters more
than anything else here.

## Reporting

Please report privately, never in a public issue:
[Report a vulnerability](https://github.com/foxsyai/mvxvest/security/advisories/new) (the Security tab
of this repository, GitHub's private vulnerability reporting). Only the maintainers see it. Include what
an attacker can do and the steps or a test that shows it. We answer within a few days and credit you if
you wish.

Never send recovery words, a private key, a PEM or keystore file or a password, yours or anyone's.
Nobody from mvxvest will ever ask for them. If one of yours may have leaked, move your claim keys,
cancel keys and funds to a new wallet: whoever holds a claim key can claim.

What happens after a report and how a holder with a stuck key or a bounced payout reaches the team is in the [incident runbook](docs/DEPLOY.md#incident-runbook).

## Checking what the site serves

Each release of the sites is signed with FOXSY's release key (Ed25519), whose fingerprint is

```
SHA256:7495 86b5 53e1 20e4 b277 c639 fb86 0c62 688a e559 d5fb 9141 d68a 4816 1707 d05e
```

It is also in `README.md`, `docs/RELEASING.md`, `release-key.pub` and each site's
`/.well-known/security.txt`. Once the owners' multisig has voted it, a note on chain names it too
([the trust root](docs/RELEASING.md#the-trust-root)). `node scripts/release/verify.mjs` checks both sites
and the contract against the newest release. A failure the team has not explained in public is worth a
private report.

## What is in scope

- The contract in `contracts/vesting`, live on MultiversX mainnet at
  `erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu`.
- The site in `dapp/`, served at https://mvxvest.io; its devnet build at https://devnet.mvxvest.io.
- The owner tooling in `scripts/` and the procedures in `docs/DEPLOY.md`.
- The signed releases: the tools in `scripts/release/`, the key in `release-key.pub` and
  `docs/RELEASING.md`.

Above all: a way to make locked tokens go anywhere other than to a claim key's holder as they vest, back
to a cancel key's holder on a cancel or to the fees the code allows. A way to block or destroy them. A
way to make a creator, a holder or the owners sign something other than what the page and the wallet
showed. Also welcome: anything in this repository that leaves a fork that follows it unsafe.

## Known and accepted

These are how mvxvest works, not holes. A report that one of them goes further than written here is welcome.

- **The contract is upgradeable by its owner,** the 2 of 3 multisig: two of its three signers can replace
  the code and with it reach everything the contract holds. Each upgrade is a vote from a reproducible
  build, recorded in CHANGELOG.md; the site warns when the code on chain is not a version it lists.
- **The owner sends on what bounced back.** A key or a payout that a wallet or a contract refused comes
  back to the contract and only a vote of the multisig sends it on; for a claim key that is the one case
  in which a vesting can be redirected. The [incident runbook](docs/DEPLOY.md#incident-runbook) says to
  whom.
- **A token's issuer keeps its powers.** A token whose issuer can pause, freeze or wipe it can be blocked
  by that issuer whatever a vesting says. The site shows what each issuer can do.
- **Keys are bearer rights.** Whoever holds a claim key claims; whoever holds a cancel key cancels. A key
  sent to the wrong wallet or stolen is not given back by anyone.

## What has been reviewed

Eight adversarial audits by Claude, an AI model, not by an outside firm. The first six (Claude Fable 5.1) have reports in `docs/reviews/`. The seventh covered signing in with MetaMask (6 Dec 2026, [#25](https://github.com/foxsyai/mvxvest/pull/25)). The eighth covered the source of v0.2.2 (21 Dec 2026, [GHSA-rhw3-h3wr-rvrg](https://github.com/foxsyai/mvxvest/security/advisories/GHSA-rhw3-h3wr-rvrg)); its follow-up is [GHSA-ggr4-gxfq-c8g2](https://github.com/foxsyai/mvxvest/security/advisories/GHSA-ggr4-gxfq-c8g2). Each finding was proven (by a test where one fits) and then fixed, accepted or left open, as each record says; the proofs are the `audit_*`, `audit2_*`, `audit3_*`, `audit4_*`, `audit5*`, `audit6*`, `audit7*` and `audit8*` tests. Contract version 5 had an audit of its own (Claude Fable 5.2, 23 Dec 2026, `docs/reviews/2026-12-23-fable-audit-v5.md`); its proofs are the `v5audit_*` tests. The deployed code is a reproducible build: rebuild it with the command
in `README.md` and compare the code hash with the one on chain.
