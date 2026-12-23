//! Version 5's audit (23 Dec 2026), on the Go VM (the one validators run).
//! Like go_vm_test, needs `mx-scenario-go` and a build (`sc-meta all build`).
//!
//! Version 5 refuses a total longer than 100 bytes in `create` and in each
//! entry of `createBatch` (sixth audit, A6-FND-02). The audit found the check
//! right. These are the controls it ran for what the tests of the change do
//! not reach: they pass on c195414.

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

/// CONTROL (passes on c195414). The spec says a cancel of several vestings
/// that large at once is refused whole and each key still cancels alone
/// (docs/CONTRACT_SPEC.md, section 5); the tests of the change show it for a
/// claim only. Two cancelable vestings of 2^800 - 1: both cancel keys at once
/// are refused by the protocol with nothing booked and no key burned, then
/// each refunds alone to the unit.
#[test]
fn control_a_cancel_of_two_largest_totals_is_refused_whole_and_each_refunds_alone() {
    run_on_go_vm("v5audit_cancel_merged_refunds.scen.json");
}

/// CONTROL (passes on c195414). `createBatch` sends the token fee of all its
/// entries in one transfer. With every total at most 100 bytes, the fee of
/// the largest batches (49, or 32 cancelable) at the highest fee the owner
/// can set (200 basis points) is 49/50 of 2^800 at most: it still fits one
/// transfer. Raising `MAX_BATCH` to 51 or `MAX_TOKEN_FEE_BPS` above 204 would
/// end that; such a creation would then be refused whole, never stuck.
#[test]
fn control_the_token_fee_of_the_largest_batch_at_the_highest_fee_fits_one_transfer() {
    run_on_go_vm("v5audit_token_fee_at_the_caps.scen.json");
}

/// CONTROL (passes on c195414). Version 5 refuses nothing for a vesting that
/// exists: one that version 4 took with a total above 100 bytes (1.5 x 2^800,
/// linear) claims and cancels after the upgrade while no more than 100 bytes
/// are due at once. The upgrade test of the change holds no such vesting.
#[test]
fn control_a_v4_vesting_above_100_bytes_still_claims_and_cancels_after_the_upgrade() {
    run_on_go_vm("v5audit_upgrade_keeps_a_v4_total_above_100_bytes.scen.json");
}

/// TEST GAP (passes on c195414; fails when `createBatch` checks only its last
/// entry, which `audit6_funds_fnd_02_batch.scen.json` does not notice: its
/// entry of 2^800 units is the last of two). The entry too large stands
/// first, in the middle and last, among 3 entries and among the 49 a batch
/// may hold: the whole batch is refused each time, with no key minted and
/// nothing taken.
#[test]
fn create_batch_refuses_the_entry_too_large_in_every_place() {
    run_on_go_vm("v5audit_batch_entry_too_large_in_every_place.scen.json");
}
