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

## What is in scope

- The contract in `contracts/vesting`, live on MultiversX mainnet at
  `erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu`.
- The site in `dapp/`, served at https://mvxvest.io.
- The owner tooling in `scripts/` and the procedures in `docs/DEPLOY.md`.

Above all: a way to make locked tokens go anywhere other than to a claim key's holder as they vest, back
to a cancel key's holder on a cancel or to the fees the code allows. A way to block or destroy them. A
way to make a creator, a holder or the owners sign something other than what the page and the wallet
showed. Also welcome: anything in this repository that leaves a fork that follows it unsafe.

## What has been reviewed

Five adversarial audits by Claude Fable 5.1, in `docs/reviews/`. Each finding was proven (by a test where one fits) and then fixed, accepted or left open, as each report records; the proofs are the `audit_*`, `audit2_*`, `audit5*`, `audit3_*` and `audit4_*` tests. The deployed code is a reproducible build: rebuild it with the command
in `README.md` and compare the code hash with the one on chain.
