//! Sixth audit (5 Dec 2026), funds, A6-FND-02, on the Go VM (the one
//! validators run). Like go_vm_test, needs `mx-scenario-go` and a build
//! (`sc-meta all build`).
//!
//! The protocol carries at most 100 bytes of a token in one transfer
//! (mx-chain-core-go `MaxLenForESDTIssueMint`; mx-chain-vm-common-go v1.6.0
//! builtInFunctions/esdtTransfer.go line 101, `max length for esdt transfer
//! value is 100`, and multiESDTNFTTransfer.go line 320, `max length for a
//! transfer value is 100`). `create` adds up
//! the entries of one token in a multi-transfer, so a total above 100 bytes
//! can be paid in as two entries. Each claim and each cancel pays in one
//! transfer per token, so such a vesting is refused by the protocol whenever
//! more than 100 bytes are due at once: after its end the claim can never
//! pay, and while more than 100 bytes are unvested the cancel cannot either.
//! The tokens stay booked as owed, so the owner cannot return them as a
//! surplus. The spec says "No dead ends: every path ends claimable or
//! refunded" (docs/CONTRACT_SPEC.md, section 5).
//!
//! Only a token with 2^800 units or more in one account can do this (more
//! than 10^240), which means a token minted for the purpose: nobody else's
//! vesting is touched, and since version 4 a claim of several keys pays each
//! token apart.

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

/// CONTROL (passes on ea6ca29). The largest total one transfer carries,
/// 2^800 - 1 units, is created, pays half (rounded down) at the middle
/// second with the key stamped, pays the rest at the end and burns the key:
/// no surplus, no deficit, the totals exact.
#[test]
fn control_the_largest_total_one_transfer_carries_pays_to_the_unit() {
    run_on_go_vm("audit6_funds_fnd_02_largest_total_pays.scen.json");
}

/// FINDING (fails on ea6ca29 and on version 4: the creation is accepted,
/// `Want: 4. Have: 0 (ok)`). A total of 2^800 units, 101 bytes, paid as
/// 2^800 - 1 and 1 in one multi-transfer and vested at once, must be refused
/// by `create`: no transfer can ever pay it out. Passes once `create`
/// refuses a total longer than 100 bytes (version 5).
#[test]
fn finding_create_refuses_a_total_no_transfer_can_pay() {
    run_on_go_vm("audit6_funds_fnd_02_total_no_transfer_can_pay.scen.json");
}

/// FINDING, the same through `createBatch` (fails on version 4: the batch is
/// accepted). One entry of 2^800 units among others makes the whole batch
/// refused. CONTROL in the same run: two entries of 2^800 - 1, whose sum is
/// above 100 bytes, are taken, so the check is on each vesting, not on what
/// the creator pays in. Claimed together, their merged payout is refused by
/// the protocol with nothing booked; each key then pays out alone to the unit
/// (docs/CONTRACT_SPEC.md, section 5).
#[test]
fn finding_create_batch_refuses_an_entry_no_transfer_can_pay() {
    run_on_go_vm("audit6_funds_fnd_02_batch.scen.json");
}
