# Decisions

Agreed with Sebastian on 2026-10-12 (brief section 10), plus design choices
made while building milestone 1.

## Agreed

| # | Topic | Decision |
|---|---|---|
| 1 | Licence | Written from scratch; Pulsar studied for ideas only. GPL-3.0-only for the repo: the MultiversX framework (`multiversx-sc`) is GPL-3.0-only and is compiled into the contract anyway. |
| 2 | Fee | Flat EGLD fee per vesting, paid by the creator on top of the deposit, never by beneficiaries. Capped at 1 EGLD in code; 0 on devnet and during the private beta. Collected by the owner multisig with `claimFees`. A creation must pay exactly the current fee. |
| 3 | Upgrades | Upgradeable by the mvxsafe multisig, also on mainnet, so a serious bug can be fixed. The site says so and names the signers and quorum; each version's code hash comes from the reproducible build. Freezing can be revisited once the contract has run cleanly for a while. |
| 4 | NFTs | `MvxVestClaimKey` / `VESTKEY` and `MvxVestCancelKey` / `VESTCANCEL`. Art: the fox head with the key on a dark card. The claim key is **green** and the cancel key **red**, so the two are told apart at a glance (decided on 12 Oct 2026). Images are served from mvxvest.io/nft/ (`claim-key-2.*`, `cancel-key.*`). |
| 5 | Splitting | Later (a v2 feature). |
| 6 | Hosting | Static build on the mvxsafe droplet behind nginx, Let's Encrypt. Domain `mvxvest.io` (bought by Sebastian); `devnet.mvxvest.io` for the devnet build. |
| 7 | Audit | No external audit firm for now (Sebastian, 12 Oct 2026). Order: mainnet first, for in-house use; then one or more large adversarial audits by Claude Fable 5.1 at max effort. They cover contract, dApp, deployment and funds; they try every malicious action. The repo was to go public after two or three clean rounds; it went public after two (see #8). |
| 8 | GitHub | `foxsyai/mvxvest`, private at first. Made **public on 14 Oct 2026** (Sebastian), after the big audit and the second audit of version 2, so the team can read it without contributor access. One or two more large adversarial audit rounds come before the official announcement. |
| 9 | Mainnet owner | The mvxsafe multisig, contract upgradeable. A single-purpose deployer wallet deploys and sets up the contract, then hands ownership to the multisig with `ChangeOwnerAddress` and sends its leftover EGLD there. The multisig was chosen over self-ownership, which would freeze the contract: no bug fix, no pause, no return of bounced keys. Sebastian chose this on 12 Oct 2026. |
| 10 | Platform fee (13 Oct 2026; rate set to 0.1% on 14 Oct) | **0.1% of each vesting's amount, in its own token, paid by the creator on top of the deposit**: a 1,000 FOXSY vesting costs 1,001 FOXSY and the beneficiary receives exactly 1,000. The fee goes straight to the owner multisig in the same transaction. **Plus 0.1 EGLD per vesting** (#2's flat fee), against spam: the share of a dust vesting rounds to nothing. 0.1% is what UNCX charges, the one major vesting platform that takes a share of the tokens; Team Finance, Streamflow, Sablier and Hedgey take none. 1% was first agreed, then lowered to match the market. The multisig can change both by vote, with the rate capped in code (2%) as the EGLD fee is (1 EGLD). Needs a contract upgrade, which ships with the next audit rounds; until then creating is free. |
| 11 | Version 3 (21 Oct 2026) | After the fourth audit Sebastian chose to build version 3, then audit it, rehearse it on devnet and put it to the multisig's vote. A claim key shows what has been claimed: each claim that pays rewrites the returned key's name (`, 25% claimed`) and attributes (`;claimed:<units>`) with `ESDTMetaDataUpdate`, while the contract holds it. A cancelable vesting's claim key says so in its name from the mint. The name was chosen over the attributes alone because marketplaces show the name. The owner can turn the stamp off (`setKeyStamping`), so a change of the protocol's metadata update can never stop claims until an upgrade. Rejected: burning and re-minting the key at each claim (a new nonce each time, half as many keys per claim, nonce chains in the dApp); making the collections dynamic (refused by the protocol for these collections). |
| 12 | A total no transfer can pay (sixth audit, A6-FND-02, 5 Dec 2026) | **Closed by version 5 (Sebastian's choice, 23 Dec 2026).** `create` accepted a total longer than 100 bytes (2^800 units or more, which only a token minted for the purpose can hold). It comes in as two transfers, but a claim or a cancel pays each token in one transfer and the protocol refuses one of more than 100 bytes, so that vesting's own tokens could stay locked for good; nobody else's money is touched. On 5 Dec 2026 the choice was no upgrade for it alone: version 4 stayed live and the test that proves it was ignored. On 23 Dec 2026 Sebastian chose to make the upgrade for it, with its own audit, a devnet rehearsal and the owners' vote, as for every version. Version 5 refuses such a total in `create` and in each entry of `createBatch`; the test runs again. The owners voted it the same day and it is live on mainnet ([MAINNET.md](MAINNET.md#version-5-23-december-2026), [CONTRACT_SPEC.md](CONTRACT_SPEC.md) section 5). |
| 13 | Signing in with MetaMask (6 Dec 2026) | Sebastian asked for MetaMask as on mvxsafe.io. MetaMask signs through the MultiversX Snap, which logs in only with a signed login token, so every wallet now signs one when connecting (sdk-dapp's native auth is one setting for all wallets). The site has no backend: the token stays in the browser and no code sends it anywhere. sdk-dapp does not check the token's signature, so the app proves it before it acts as the address and ends a session it cannot prove (`dapp/src/chain/provenSignIn.ts`, as mvxsafe's audits asked). What a wallet hands back is posted only with the nonce sdk-dapp set, a gas limit no lower than built and at most a guardian's 50,000 higher and a gas price no higher than sdk-dapp's own sign panel can offer: 30 times the network's minimum. Each site's content policy frames only its own network's Snap page. Rejected: leaving MetaMask out so that connecting signs nothing. |

## Design choices (milestone 1)

- **State in storage, stable nonces.** Unlike Pulsar, which re-mints the
  payment token on every claim, each key keeps its nonce for life; mutable
  state (`claimed`, `cancelledAt`) is in storage keyed by vesting id. The
  contract never reads NFT attributes, so they are plain display data.
- **One formula for every schedule** (spec section 1): a cliff with an optional
  amount, then linear, stepped or explicit tranches. Covers startup-style
  catch-up cliffs, "X% at TGE then linear", time locks and calendar schedules.
- **Stepped rounding** is `floor(rest * k / n)`: steps differ by at most one
  unit and the total is exact at the end, with no "divisible by 1000" rule.
- **Claim and cancel accept several keys** in one transaction ("Claim all");
  payouts are merged per token.
- **Indexes for the dApp without an indexer:** vestings by creator and by
  token (paged), totals per token, nonce to vesting.
- **The vesting records its original beneficiary** for display; only the
  current holder of the claim key can claim.
- **Bounce recovery, owner only.** A transfer to a smart contract that cannot
  receive tokens bounces back. `recoverBouncedKey` (one key per call) and
  `recoverSurplus` (only what exceeds what is owed) let the owner multisig
  return it, so no bounce locks anything forever. Only the owner: letting the
  creator recover keys was the source of a finding in every review. With an
  upgradeable contract the multisig is trusted anyway, so this adds no new
  trust.
- **Limits:** 120 tranches, 49 vestings per batch or 32 cancelable ones (the
  network's limit of 100 built-in calls per transaction: 50 and 33 would make
  101, measured on devnet; see MEASUREMENTS.md), 64-byte labels, 30-year
  horizon, pages of 100.
- **Keys cannot be burned by holders:** new collections get the protocol's
  `ESDTRoleBurnForAll`; `disableKeyBurnByHolders` removes it, so nobody can
  destroy a claim key and lock a vesting forever by accident.
- **Payments:** EGLD is accepted both as plain value and as `EGLD-000000`
  inside a multi-transfer. `create` takes the total as an argument (like
  `createBatch`), so the payment must be exactly the total plus the fee.
- **Deployed non-payable** (and not payable by smart contracts), so stray
  transfers bounce. Nothing depends on it for safety.
- **Two VMs in the tests:** the Rust test VM for the full suite; the Go VM
  (the one validators run) for deploy, the full lifecycle, every payment and
  payout shape, recovery and the largest batch, because the two VMs differ
  (second review).

## Reviews

- 2026-10-12, internal adversarial review of the contract, then a second and
  a third review of the fixes: [reviews/2026-10-12-contract.md](reviews/2026-10-12-contract.md).
