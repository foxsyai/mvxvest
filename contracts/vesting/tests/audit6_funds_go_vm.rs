//! Sixth audit (5 Dec 2026), funds, on the Go VM (the one validators run).
//! Like go_vm_test, needs `mx-scenario-go` and a build (`sc-meta all build`).
//!
//! The payment shapes of the brief, each against the endpoint it could hurt,
//! with the protocol's own built-in functions deciding: SFT and MetaESDT as
//! the vested token and as a key, a look-alike collection at the same nonce,
//! no payment, plain EGLD, a total one unit off, quantities 0 and 2 of a
//! key, payments to views and to the owner's endpoints, a second issue of a
//! key collection, and what the owner can reach while every key is with its
//! holder.
//!
//! Shapes a wallet cannot even put in a transaction, so they cannot be
//! steps (seen on ea6ca29 by running each step alone; the runner stops in the
//! protocol's transfer, before the contract runs):
//! - a stranger sends a key at quantity 0 or 1, claim or cancel:
//!   `new NFT data on sender`;
//! - the holder sends the key at quantity 0 or 2: `invalid NFT quantity`;
//! - 0 units of a token to `create`: `negative value`;
//! - more of a token than the sender has: `insufficient funds`.
//!
//! The same quantities are steps here when a contract sends them, since a
//! contract's transfer is a transaction result and not a transaction.

use std::{path::PathBuf, process::Command};

fn run_on_go_vm(scenario: &str) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("scenarios")
        .join(scenario);
    let output = Command::new("mx-scenario-go")
        .arg("run")
        .arg(&path)
        .output()
        .unwrap_or_else(|error| {
            panic!(
                "these tests need the Go VM runner `mx-scenario-go` ({error}): \
                 install it with `sc-meta install mx-scenario-go`"
            )
        });
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(
        output.status.success() && text.contains("SUCCESS"),
        "{scenario} failed on the Go VM:\n{text}"
    );
}

/// SAFE. `create` takes one fungible token and nothing else: an SFT, a
/// MetaESDT, a key, a fungible token next to an SFT in either order or two
/// fungible tokens are refused, and so is a total one unit off, EGLD next to
/// the token while the fee is 0, and no payment. `claim` and `cancel` take
/// only keys of the contract's own two collections: an SFT, a MetaESDT, the
/// vested token, plain EGLD, no payment and a look-alike collection with the
/// same ticker and nonce are refused.
///
/// A contract that holds a claim key cannot send 0 or 2 of it (`invalid NFT
/// quantity`), and a contract cannot name a key it does not hold at quantity
/// 0, 1 or 2 (`new NFT data on sender`): the vesting contract never runs, so
/// its lack of a quantity check of its own is never reached.
///
/// A view or an owner endpoint called with EGLD or a token fails whole. The
/// owner cannot issue a key collection a second time (`Token ID already
/// set`), cannot take locked tokens as a surplus, nor a key its holder has.
///
/// A key the contract holds shows as a surplus of 1 under an identifier
/// made of the collection and the nonce byte, because that is the key's
/// balance entry. The contract would pay it; the protocol refuses a balance
/// that is not fungible (`only fungible tokens have balance transfer`), so a
/// key leaves the contract only through `recoverBouncedKey`, and only by the
/// owner.
///
/// After all of it the terms pay to the unit: a cancel at half returns half
/// to the creator, each claim key then pays the frozen half and burns, a
/// contract holder is paid like a wallet, and the books show no surplus and
/// no deficit.
#[test]
fn safe_every_payment_shape_and_the_owners_reach() {
    run_on_go_vm("audit6_funds_payment_shapes.scen.json");
}
