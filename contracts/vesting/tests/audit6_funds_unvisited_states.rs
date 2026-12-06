//! Sixth audit (5 Dec 2026), funds: states the random walks and the boundary
//! proofs of the fourth and fifth audits never visit. Every test here is a
//! SAFE proof: it passes on ea6ca29.
//!
//! Those walks create from one account, on schedules a few thousand seconds
//! long, with fees collected by one owner that never changes. Here:
//! - the EGLD books around the accrued fees, to the unit (a mutant that
//!   left the fees out of `getDeficit` survived the whole suite);
//! - three creators, one of them the owner itself, at both fee caps;
//! - an owner change in the middle of a vesting's life;
//! - developer rewards, which the protocol keeps beside the balance;
//! - a start in 1970 and an end at the 30 year horizon, for all three
//!   curves, against a model on another big integer library;
//! - a total as large as one transfer can carry (100 bytes).

mod common;

use common::*;
use multiversx_sc_scenario::imports::*;
use num_bigint::BigUint as Big;

/// 30 years: `MAX_HORIZON` in create.rs.
const HORIZON: u64 = 30 * 365 * 24 * 60 * 60;
const LABEL: &str = "a6";

fn set_fee(f: &mut Fixture, fee: u128) {
    f.world
        .tx()
        .from(OWNER)
        .to(SC)
        .typed(MvxvestProxy)
        .set_fee(big(fee))
        .run();
}

fn set_token_fee(f: &mut Fixture, bps: u32) {
    f.world
        .tx()
        .from(OWNER)
        .to(SC)
        .typed(MvxvestProxy)
        .set_token_fee(bps)
        .run();
}

/// `create` with the total said apart from the payment, as the dApp signs it.
fn create(
    f: &mut Fixture,
    from: TestAddress,
    beneficiary: TestAddress,
    total: BigUint<StaticApi>,
    schedule: Schedule<StaticApi>,
    cancelable: bool,
    payment: ManagedVec<StaticApi, Payment<StaticApi>>,
) -> u64 {
    f.world
        .tx()
        .from(from)
        .to(SC)
        .typed(MvxvestProxy)
        .create(beneficiary, total, schedule, cancelable, LABEL)
        .payment(payment)
        .returns(ReturnsResult)
        .run()
}

fn surplus(f: &mut Fixture, id: TokenId<StaticApi>) -> BigUint<StaticApi> {
    f.world
        .query()
        .to(SC)
        .typed(MvxvestProxy)
        .get_surplus(id)
        .returns(ReturnsResult)
        .run()
}

fn deficit(f: &mut Fixture, id: TokenId<StaticApi>) -> BigUint<StaticApi> {
    f.world
        .query()
        .to(SC)
        .typed(MvxvestProxy)
        .get_deficit(id)
        .returns(ReturnsResult)
        .run()
}

fn vested_at(f: &mut Fixture, id: u64, t: u64) -> BigUint<StaticApi> {
    f.world
        .query()
        .to(SC)
        .typed(MvxvestProxy)
        .get_vested_at(id, t)
        .returns(ReturnsResult)
        .run()
}

fn created_by(f: &mut Fixture, creator: TestAddress) -> Vec<u64> {
    f.world
        .query()
        .to(SC)
        .typed(MvxvestProxy)
        .get_vestings_by_creator(creator, 0u64, 100u64)
        .returns(ReturnsResult)
        .run()
        .into_iter()
        .collect()
}

fn recover_surplus(
    f: &mut Fixture,
    from: TestAddress,
    id: TokenId<StaticApi>,
    to: TestAddress,
    amount: Option<u128>,
) -> Result<(), String> {
    let amount = match amount {
        Some(amount) => OptionalValue::Some(big(amount)),
        None => OptionalValue::None,
    };
    f.world
        .tx()
        .from(from)
        .to(SC)
        .typed(MvxvestProxy)
        .recover_surplus(id, to, amount)
        .returns(ReturnsHandledOrError::new())
        .run()
        .map_err(|error| error.message)
}

fn claim_fees(f: &mut Fixture, from: TestAddress) -> Result<(), String> {
    f.world
        .tx()
        .from(from)
        .to(SC)
        .typed(MvxvestProxy)
        .claim_fees()
        .returns(ReturnsHandledOrError::new())
        .run()
        .map_err(|error| error.message)
}

fn to_model(value: &BigUint<StaticApi>) -> Big {
    Big::from_bytes_be(value.to_bytes_be().as_slice())
}

fn from_model(value: &Big) -> BigUint<StaticApi> {
    BigUint::from_bytes_be(&value.to_bytes_be())
}

/// The spec's formula on another big integer library: nothing before the
/// cliff, everything from the end, in between the cliff amount plus the
/// share of the rest the curve has released since the start.
enum Shape {
    Linear,
    Stepped(u64),
    Tranches(Vec<(u64, Big)>),
}

struct Model {
    start: u64,
    cliff: u64,
    cliff_amount: Big,
    end: u64,
    total: Big,
    shape: Shape,
}

impl Model {
    fn vested(&self, t: u64) -> Big {
        if t < self.cliff {
            return Big::from(0u32);
        }
        if t >= self.end {
            return self.total.clone();
        }
        let rest = &self.total - &self.cliff_amount;
        let released = match &self.shape {
            Shape::Linear => rest * (t - self.start) / (self.end - self.start),
            Shape::Stepped(interval) => {
                let steps = (self.end - self.start).div_ceil(*interval);
                rest * ((t - self.start) / interval) / steps
            }
            Shape::Tranches(list) => list
                .iter()
                .filter(|(time, _)| *time <= t)
                .fold(Big::from(0u32), |sum, (_, amount)| sum + amount),
        };
        &self.cliff_amount + released
    }
}

/// SAFE. `getDeficit` and `getSurplus` of EGLD count the fees the contract
/// still holds, to the unit, on both sides of the line. The balance is
/// moved by hand (no path in the code does it): one unit short of the total
/// plus the fee is a deficit of one, not zero.
#[test]
fn safe_the_egld_books_count_the_accrued_fees_to_the_unit() {
    let mut f = Fixture::new();
    let fee = EGLD / 100;
    set_fee(&mut f, fee);
    let id = f.create(
        CREATOR,
        ALICE,
        linear(T0, T0, 0, T0 + 1_000),
        false,
        payments(&[(None, 1_000 + fee)]),
    );
    f.world.check_account(SC).balance(big(1_000 + fee));
    assert_eq!(f.fees_accrued(), big(fee));
    assert_eq!(surplus(&mut f, native()), big(0));
    assert_eq!(deficit(&mut f, native()), big(0));

    // One unit short of what is owed and the fees.
    f.world.set_egld_balance(SC, big(1_000 + fee - 1));
    assert_eq!(deficit(&mut f, native()), big(1));
    assert_eq!(surplus(&mut f, native()), big(0));
    // The fees are missing: the deficit is the fee, not zero.
    f.world.set_egld_balance(SC, big(1_000));
    assert_eq!(deficit(&mut f, native()), big(fee));
    // The fees and one unit of the vesting.
    f.world.set_egld_balance(SC, big(999));
    assert_eq!(deficit(&mut f, native()), big(fee + 1));
    assert_eq!(surplus(&mut f, native()), big(0));

    // Seven units above: a surplus of seven, and the owner takes seven, not eight.
    f.world.set_egld_balance(SC, big(1_000 + fee + 7));
    assert_eq!(surplus(&mut f, native()), big(7));
    assert_eq!(deficit(&mut f, native()), big(0));
    assert_eq!(
        recover_surplus(&mut f, OWNER, native(), BOB, Some(8)),
        Err("amount above the surplus".to_string())
    );
    assert_eq!(recover_surplus(&mut f, OWNER, native(), BOB, None), Ok(()));
    f.world.check_account(BOB).balance(big(100 * EGLD + 7));
    assert_eq!(surplus(&mut f, native()), big(0));
    assert_eq!(
        recover_surplus(&mut f, OWNER, native(), BOB, Some(1)),
        Err("no surplus".to_string())
    );

    // The fee leaves as a fee, the total as a claim, and nothing is left.
    assert_eq!(claim_fees(&mut f, OWNER), Ok(()));
    f.world.check_account(SC).balance(big(1_000));
    assert_eq!(deficit(&mut f, native()), big(0));
    f.set_time(T0 + 1_000);
    f.claim(ALICE, &[id]);
    f.world.check_account(SC).balance(big(0));
    f.world
        .check_account(ALICE)
        .balance(big(100 * EGLD + 1_000));
    f.check_invariant(None);
}

/// SAFE. Three creators at both fee caps (1 EGLD and 2%), one of them the
/// owner itself. The owner's token fee leaves it and comes back in the same
/// call; it also vests EGLD for itself, so creator, beneficiary and fee
/// receiver are one account. A second creator sends a batch whose fee is
/// the sum of each entry's rounded share (200), not the share of the sum
/// (203). Each creator's list holds its own vestings, each cancel pays
/// whoever holds the cancel key, each claim pays whoever holds the claim
/// key, and the owner ends with the fees and what its own keys pay.
#[test]
fn safe_three_creators_and_the_owner_as_one_at_both_fee_caps() {
    let mut f = Fixture::new();
    set_fee(&mut f, EGLD);
    set_token_fee(&mut f, 200);
    for who in [ALICE, BOB, OWNER] {
        f.world
            .set_esdt_balance(who, FOX.as_str().as_bytes(), big(1_000_000));
    }
    let schedule = || linear(T0, T0, 0, T0 + 1_000);

    // 1: Alice vests 10 000 FOX for Bob: 10 200 FOX and 1 EGLD.
    let one = create(
        &mut f,
        ALICE,
        BOB,
        big(10_000),
        schedule(),
        true,
        payments(&[(Some(FOX), 10_200), (None, EGLD)]),
    );
    f.world
        .check_account(OWNER)
        .esdt_balance(FOX, big(1_000_200));
    f.world.check_account(ALICE).esdt_balance(FOX, big(989_800));
    f.world.check_account(SC).esdt_balance(FOX, big(10_000));
    assert_eq!(f.fees_accrued(), big(EGLD));

    // 2: the owner vests 5 000 FOX for Alice: its own 100 FOX of fee come back to it.
    let two = create(
        &mut f,
        OWNER,
        ALICE,
        big(5_000),
        schedule(),
        true,
        payments(&[(Some(FOX), 5_100), (None, EGLD)]),
    );
    f.world.check_account(OWNER).esdt_balance(FOX, big(995_200));
    f.world.check_account(SC).esdt_balance(FOX, big(15_000));

    // 3: Bob vests 3 EGLD for himself: 3 EGLD, 0.06 EGLD of share fee, 1 EGLD flat.
    let three = create(
        &mut f,
        BOB,
        BOB,
        big(3 * EGLD),
        schedule(),
        false,
        payments(&[(None, 3 * EGLD + 3 * EGLD / 50 + EGLD)]),
    );
    // 4: the owner vests 2 EGLD for itself: its 0.04 EGLD of share fee come back to it.
    let four = create(
        &mut f,
        OWNER,
        OWNER,
        big(2 * EGLD),
        schedule(),
        true,
        payments(&[(None, 2 * EGLD + 2 * EGLD / 50 + EGLD)]),
    );
    // The owner started with 10 EGLD, paid 0.1 to issue the keys, 1 for
    // vesting 2 and 3 for vesting 4, and got Bob's 0.06 of share fee.
    let owner_egld = 10 * EGLD - 2 * ISSUE_COST - EGLD + 3 * EGLD / 50 - 3 * EGLD;
    f.world.check_account(OWNER).balance(big(owner_egld));
    f.world.check_account(SC).balance(big(9 * EGLD));
    assert_eq!(f.fees_accrued(), big(4 * EGLD));

    // 5 to 8: Bob's batch for the owner, himself twice and Alice. Each entry
    // pays 2% rounded down (20, 40, 60, 80), so the batch pays 200 and not
    // the 203 that 2% of the sum would be.
    let batch = |f: &mut Fixture, fee: u128| {
        let mut entries = MultiValueEncoded::new();
        for (who, total) in [
            (OWNER, 1_049u128),
            (BOB, 2_049),
            (BOB, 3_049),
            (ALICE, 4_049),
        ] {
            entries.push((who.to_managed_address(), big(total), schedule()).into());
        }
        f.world
            .tx()
            .from(BOB)
            .to(SC)
            .typed(MvxvestProxy)
            .create_batch(false, LABEL, entries)
            .payment(payments(&[(Some(FOX), 10_196 + fee), (None, 4 * EGLD)]))
            .returns(ReturnsHandledOrError::new().returns(ReturnsResult))
            .run()
            .map(|ids: MultiValueEncoded<StaticApi, u64>| {
                ids.to_vec().into_iter().collect::<Vec<u64>>()
            })
            .map_err(|error| error.message)
    };
    assert_eq!(
        batch(&mut f, 203),
        Err("payment must equal the vested total plus the fee".to_string())
    );
    let ids = batch(&mut f, 200).unwrap();
    let (five, six, seven, eight) = (ids[0], ids[1], ids[2], ids[3]);
    f.world.check_account(OWNER).esdt_balance(FOX, big(995_400));
    f.world.check_account(BOB).esdt_balance(FOX, big(989_604));
    f.world.check_account(SC).esdt_balance(FOX, big(25_196));
    f.world.check_account(SC).balance(big(13 * EGLD));
    assert_eq!(f.fees_accrued(), big(8 * EGLD));
    f.check_invariant(Some(FOX));
    f.check_invariant(None);

    assert_eq!(created_by(&mut f, ALICE), vec![one]);
    assert_eq!(created_by(&mut f, OWNER), vec![two, four]);
    assert_eq!(
        created_by(&mut f, BOB),
        vec![three, five, six, seven, eight]
    );
    assert_eq!(created_by(&mut f, CREATOR), Vec::<u64>::new());
    f.check_holds_key(BOB, KeyKind::Claim, one, one, FOX.as_str());
    f.check_holds_key(ALICE, KeyKind::Cancel, one, one, FOX.as_str());
    f.check_holds_key(ALICE, KeyKind::Claim, two, two, FOX.as_str());
    f.check_holds_key(OWNER, KeyKind::Cancel, two, two, FOX.as_str());
    f.check_holds_key(OWNER, KeyKind::Claim, four, four, "EGLD-000000");
    f.check_holds_key(OWNER, KeyKind::Claim, five, five, FOX.as_str());

    // +400, 40%: every holder claims all its keys in one call.
    f.set_time(T0 + 400);
    f.claim(BOB, &[one, three, six, seven]);
    f.world.check_account(BOB).esdt_balance(FOX, big(995_642));
    f.claim(ALICE, &[two, eight]);
    f.world.check_account(ALICE).esdt_balance(FOX, big(993_419));
    f.claim(OWNER, &[four, five]);
    f.world.check_account(OWNER).esdt_balance(FOX, big(995_819));
    f.world
        .check_account(OWNER)
        .balance(big(owner_egld + 4 * EGLD / 5));

    // +600, 60%: the owner cancels the two vestings it created, like any
    // creator: it gets the 2 000 FOX and the 0.8 EGLD not yet vested, and
    // nothing of what had vested for Alice.
    f.set_time(T0 + 600);
    // A cancel key's number is its own: vesting 3 has none, so vesting 4's is the third.
    let cancel_key = |f: &mut Fixture, id: u64| f.view(id).vesting.cancel_nonce;
    let (cancel_one, cancel_two, cancel_four) = (
        cancel_key(&mut f, one),
        cancel_key(&mut f, two),
        cancel_key(&mut f, four),
    );
    assert_eq!((cancel_one, cancel_two, cancel_four), (1, 2, 3));
    f.cancel(OWNER, &[cancel_two, cancel_four]);
    f.world.check_account(OWNER).esdt_balance(FOX, big(997_819));
    f.world
        .check_account(OWNER)
        .balance(big(owner_egld + 8 * EGLD / 5));
    // Alice cancels the one she created for Bob.
    f.cancel(ALICE, &[cancel_one]);
    f.world.check_account(ALICE).esdt_balance(FOX, big(997_419));
    // Owning the contract opens no key a holder has.
    for (id, kind) in [
        (one, KeyKind::Claim),
        (two, KeyKind::Claim),
        (six, KeyKind::Claim),
    ] {
        f.world
            .tx()
            .from(OWNER)
            .to(SC)
            .typed(MvxvestProxy)
            .recover_bounced_key(id, kind, OWNER)
            .returns(ExpectError(4, "the contract does not hold this key"))
            .run();
    }
    assert_eq!(
        recover_surplus(&mut f, OWNER, token(FOX), OWNER, None),
        Err("no surplus".to_string())
    );
    assert_eq!(
        recover_surplus(&mut f, OWNER, native(), OWNER, None),
        Err("no surplus".to_string())
    );

    // The end: what each cancel froze and the rest of the others.
    f.set_time(T0 + 1_000);
    f.claim(BOB, &[one, three, six, seven]);
    f.claim(ALICE, &[two, eight]);
    f.claim(OWNER, &[four, five]);
    f.world.check_account(BOB).esdt_balance(FOX, big(1_000_702));
    f.world
        .check_account(ALICE)
        .esdt_balance(FOX, big(1_000_849));
    f.world.check_account(OWNER).esdt_balance(FOX, big(998_449));
    f.world.check_account(SC).esdt_balance(FOX, big(0));
    f.world.check_account(SC).balance(big(8 * EGLD));
    f.world.check_account(ALICE).balance(big(99 * EGLD));
    // Bob paid 5 EGLD of flat fees and 0.06 of share fee; his own 3 EGLD came back to him.
    f.world
        .check_account(BOB)
        .balance(big(100 * EGLD - 5 * EGLD - 3 * EGLD / 50));
    f.world
        .check_account(OWNER)
        .balance(big(owner_egld + 2 * EGLD));

    assert_eq!(claim_fees(&mut f, BOB), Err(ERR_ONLY_OWNER.to_string()));
    assert_eq!(claim_fees(&mut f, OWNER), Ok(()));
    f.world
        .check_account(OWNER)
        .balance(big(owner_egld + 10 * EGLD));
    f.world.check_account(SC).balance(big(0));
    let fox = f.totals(token(FOX));
    assert_eq!(fox.deposited, big(25_196));
    assert_eq!(fox.claimed, big(19_196));
    assert_eq!(fox.refunded, big(6_000));
    let egld = f.totals(native());
    assert_eq!(egld.deposited, big(5 * EGLD));
    assert_eq!(egld.claimed, big(21 * EGLD / 5));
    assert_eq!(egld.refunded, big(4 * EGLD / 5));
    for id in [token(FOX), native()] {
        assert_eq!(surplus(&mut f, id.clone()), big(0));
        assert_eq!(deficit(&mut f, id), big(0));
    }
    f.check_invariant(Some(FOX));
    f.check_invariant(None);
}

/// SAFE. The owner hands the contract to another account in the middle of a
/// vesting's life (`ChangeOwnerAddress`, a protocol call only the owner can
/// make: mx-chain-vm-common-go v1.6.0 builtInFunctions/changeOwnerAddress.go
/// line 76; this VM's stand-in does not check the caller, so only the
/// owner's own call is shown). The new owner gets what an owner gets: the
/// flat fees not yet collected and the fees of later creations. It reaches
/// no locked token and no key, and the old owner reaches nothing at all.
#[test]
fn safe_a_new_owner_inherits_the_fees_and_nothing_else() {
    let mut f = Fixture::new();
    set_fee(&mut f, EGLD / 10);
    set_token_fee(&mut f, 100);
    let one = create(
        &mut f,
        CREATOR,
        ALICE,
        big(10_000),
        linear(T0, T0, 0, T0 + 1_000),
        true,
        payments(&[(Some(FOX), 10_100), (None, EGLD / 10)]),
    );
    f.world.check_account(OWNER).esdt_balance(FOX, big(100));

    f.world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("ChangeOwnerAddress")
        .argument(&BOB.to_managed_address::<StaticApi>())
        .run();

    // The old owner is a stranger now.
    assert_eq!(claim_fees(&mut f, OWNER), Err(ERR_ONLY_OWNER.to_string()));
    assert_eq!(
        recover_surplus(&mut f, OWNER, token(FOX), OWNER, None),
        Err(ERR_ONLY_OWNER.to_string())
    );
    f.world
        .tx()
        .from(OWNER)
        .to(SC)
        .typed(MvxvestProxy)
        .pause_creation()
        .returns(ExpectError(4, ERR_ONLY_OWNER))
        .run();
    f.world
        .tx()
        .from(OWNER)
        .to(SC)
        .typed(MvxvestProxy)
        .recover_bounced_key(one, KeyKind::Claim, OWNER)
        .returns(ExpectError(4, ERR_ONLY_OWNER))
        .run();

    // The new owner reaches no locked token and no key.
    assert_eq!(
        recover_surplus(&mut f, BOB, token(FOX), BOB, None),
        Err("no surplus".to_string())
    );
    assert_eq!(
        recover_surplus(&mut f, BOB, native(), BOB, None),
        Err("no surplus".to_string())
    );
    for kind in [KeyKind::Claim, KeyKind::Cancel] {
        f.world
            .tx()
            .from(BOB)
            .to(SC)
            .typed(MvxvestProxy)
            .recover_bounced_key(one, kind, BOB)
            .returns(ExpectError(4, "the contract does not hold this key"))
            .run();
    }
    // It collects the flat fee paid under the old owner.
    assert_eq!(claim_fees(&mut f, BOB), Ok(()));
    f.world
        .check_account(BOB)
        .balance(big(100 * EGLD + EGLD / 10));

    // The next creation pays its share to the new owner, not to the old one.
    let two = create(
        &mut f,
        CREATOR,
        ALICE,
        big(20_000),
        linear(T0, T0, 0, T0 + 1_000),
        false,
        payments(&[(Some(FOX), 20_200), (None, EGLD / 10)]),
    );
    f.world.check_account(BOB).esdt_balance(FOX, big(200));
    f.world.check_account(OWNER).esdt_balance(FOX, big(100));
    assert_eq!(f.fees_accrued(), big(EGLD / 10));

    // The vestings pay as their terms say, whoever owns the contract.
    f.set_time(T0 + 500);
    f.claim(ALICE, &[one, two]);
    f.check_fox(ALICE, 15_000);
    f.cancel(CREATOR, &[one]);
    f.set_time(T0 + 1_000);
    f.claim(ALICE, &[two]);
    f.check_fox(ALICE, 25_000);
    f.world.check_account(SC).esdt_balance(FOX, big(0));
    f.check_invariant(Some(FOX));
    f.check_invariant(None);
}

/// SAFE. Developer rewards (the share of gas fees the protocol sets aside
/// for a contract's owner) are kept beside the balance: the books do not
/// see them, collecting them moves nothing the contract owes, and only the
/// owner can collect them (here and in the protocol: mx-chain-vm-common-go
/// v1.6.0 builtInFunctions/claimDeveloperRewards.go line 57).
#[test]
fn safe_developer_rewards_are_beside_the_books() {
    let mut f = Fixture::new();
    set_fee(&mut f, EGLD / 10);
    let id = f.create(
        CREATOR,
        ALICE,
        linear(T0, T0, 0, T0 + 1_000),
        false,
        payments(&[(None, 5 * EGLD + EGLD / 10)]),
    );
    f.world.set_developer_rewards(SC, 12_345u64);
    f.world.check_account(SC).balance(big(5 * EGLD + EGLD / 10));
    assert_eq!(surplus(&mut f, native()), big(0));
    assert_eq!(deficit(&mut f, native()), big(0));

    f.world
        .tx()
        .from(MALLORY)
        .to(SC)
        .raw_call("ClaimDeveloperRewards")
        .returns(ExpectError(10, "operation in account not permitted"))
        .run();
    let owner_before = 10 * EGLD - 2 * ISSUE_COST;
    f.world.check_account(OWNER).balance(big(owner_before));
    f.world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("ClaimDeveloperRewards")
        .run();
    f.world
        .check_account(OWNER)
        .balance(big(owner_before + 12_345));

    // Nothing the contract owes moved.
    f.world.check_account(SC).balance(big(5 * EGLD + EGLD / 10));
    assert_eq!(surplus(&mut f, native()), big(0));
    assert_eq!(deficit(&mut f, native()), big(0));
    f.check_invariant(None);
    f.set_time(T0 + 1_000);
    f.claim(ALICE, &[id]);
    f.world.check_account(ALICE).balance(big(105 * EGLD));
    assert_eq!(claim_fees(&mut f, OWNER), Ok(()));
    f.world.check_account(SC).balance(big(0));
}

/// SAFE. Schedules as long as the contract allows: a start at second 0
/// (1970) and an end exactly at the 30 year horizon, one second more being
/// refused. A linear vesting with a cliff amount, a stepped one whose
/// interval does not divide the duration and one of 120 tranches are read
/// at their edges and at 200 seconds spread over the 30 years, claimed on
/// the way, cancelled, and claimed to the end: every figure equals the
/// model's and each total splits exactly into claims and refund.
#[test]
fn safe_a_start_in_1970_and_an_end_at_the_horizon_split_exactly() {
    let mut f = Fixture::new();
    let end = T0 + HORIZON;
    let total = 10u128.pow(35) + 7;

    f.create_fails(
        ALICE.to_managed_address(),
        linear(0, T0, 0, end + 1),
        true,
        payments(&[(Some(FOX), total)]),
        "schedule ends too far in the future",
    );

    let cliff = T0 + 10 * 365 * DAY;
    let tranche_times: Vec<u64> = (1..=120u64).map(|i| T0 + i * (HORIZON / 120)).collect();
    let tranche_amounts: Vec<u128> = (1..=120u128).map(|i| i * 10u128.pow(30) + i).collect();
    let tranche_total: u128 = tranche_amounts.iter().sum();
    let list: Vec<(u64, u128)> = tranche_times
        .iter()
        .copied()
        .zip(tranche_amounts.iter().copied())
        .collect();
    let mut tranche_schedule = tranches(0, &list);
    tranche_schedule.cliff = cliff;
    assert_eq!(tranche_schedule.end, end);

    let models = [
        Model {
            start: 0,
            cliff,
            cliff_amount: Big::from(12_345u32),
            end,
            total: Big::from(total),
            shape: Shape::Linear,
        },
        Model {
            start: 0,
            cliff: 0,
            cliff_amount: Big::from(0u32),
            end,
            total: Big::from(total),
            shape: Shape::Stepped(7 * DAY + 1),
        },
        Model {
            start: 0,
            cliff,
            cliff_amount: Big::from(0u32),
            end,
            total: Big::from(tranche_total),
            shape: Shape::Tranches(
                list.iter()
                    .map(|(time, amount)| (*time, Big::from(*amount)))
                    .collect(),
            ),
        },
    ];
    let ids = [
        f.create_fox(ALICE, total, linear(0, cliff, 12_345, end), true),
        f.create_fox(ALICE, total, stepped(0, end, 7 * DAY + 1), true),
        f.create_fox(ALICE, tranche_total, tranche_schedule, true),
    ];

    // The edges of each, read as a view at any second, past or future.
    for (id, model) in ids.iter().zip(&models) {
        let mut seconds = vec![0, 1, T0 - 1, T0, cliff - 1, cliff, cliff + 1];
        seconds.extend([end - 1, end, end + 1, u64::MAX]);
        seconds.extend(tranche_times.iter().flat_map(|t| [t - 1, *t]));
        for t in seconds {
            assert_eq!(
                to_model(&vested_at(&mut f, *id, t)),
                model.vested(t),
                "vesting {id} at {t}"
            );
        }
    }

    // 200 moments spread over about 25 of the 30 years, a claim at each for
    // every key that has something to pay; then a cancel; then the end.
    let mut claimed = [Big::from(0u32), Big::from(0u32), Big::from(0u32)];
    let mut claims = [0u32; 3];
    let mut seed = 0x05ee_da6f_00d5_u64;
    let mut now = T0;
    for _ in 0..200 {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        now += 1 + (seed >> 33) % (25 * 365 * DAY / 100);
        f.set_time(now);
        for index in 0..3 {
            let due = models[index].vested(now) - &claimed[index];
            let view = f.view(ids[index]);
            assert_eq!(
                to_model(&view.claimable),
                due,
                "claimable of {} at {now}",
                ids[index]
            );
            if due > Big::from(0u32) {
                f.claim(ALICE, &[ids[index]]);
                claimed[index] += &due;
                claims[index] += 1;
                assert_eq!(to_model(&f.view(ids[index]).claimed), claimed[index]);
            }
        }
    }
    assert!(
        cliff < now && now < end,
        "the walk ends between the cliff and the end"
    );
    // Not a walk that never claimed: the linear one pays at most moments
    // after its cliff, the others at a good share of them.
    assert!(claims.iter().all(|count| *count >= 30), "{claims:?}");

    // The creator cancels all three at one second: the refund is the rest, exactly.
    let creator_before = 10u128.pow(36) - 2 * total - tranche_total;
    f.check_fox(CREATOR, creator_before);
    f.cancel(CREATOR, &[ids[0], ids[1], ids[2]]);
    let mut refunded = Big::from(0u32);
    for (index, model) in models.iter().enumerate() {
        let vested = model.vested(now);
        let view = f.view(ids[index]);
        assert_eq!(view.cancelled_at, now);
        assert_eq!(to_model(&view.final_amount), vested);
        assert_eq!(to_model(&view.refunded), &model.total - &vested);
        refunded += &model.total - &vested;
    }
    f.world
        .check_account(CREATOR)
        .esdt_balance(FOX, from_model(&(Big::from(creator_before) + &refunded)));

    // Thirty years on, each key pays what the cancel froze and no more.
    f.set_time(end + 1);
    let mut paid = Big::from(0u32);
    for (index, model) in models.iter().enumerate() {
        let frozen = model.vested(now);
        let due = &frozen - &claimed[index];
        assert_eq!(to_model(&f.view(ids[index]).claimable), due);
        f.claim(ALICE, &[ids[index]]);
        claimed[index] += &due;
        assert_eq!(claimed[index], frozen);
        paid += &frozen;
    }
    f.world
        .check_account(ALICE)
        .esdt_balance(FOX, from_model(&paid));
    assert_eq!(
        &paid + &refunded,
        Big::from(2 * total + tranche_total),
        "claims and refunds add up to the totals"
    );
    f.world.check_account(SC).esdt_balance(FOX, big(0));
    f.check_invariant(Some(FOX));
    assert_eq!(surplus(&mut f, token(FOX)), big(0));
    assert_eq!(deficit(&mut f, token(FOX)), big(0));
}

/// SAFE. A total as large as one transfer can carry: 2^800 - 1 units, 100
/// bytes, the protocol's limit for an ESDT transfer (mx-chain-core-go
/// `MaxLenForESDTIssueMint`). Linear with a cliff amount over an odd
/// duration, read and claimed at seven seconds, cancelled, claimed to the
/// end: every figure equals the model's on another big integer library.
/// (One unit more is A6-FND-02.)
#[test]
fn safe_the_largest_total_a_transfer_carries_splits_exactly() {
    const BIG: TestTokenId = TestTokenId::new("BIG-a1b2c3");
    let mut f = Fixture::new();
    let total = (Big::from(1u32) << 800u32) - 1u32;
    assert_eq!(total.to_bytes_be().len(), 100);
    f.world
        .set_esdt_balance(CREATOR, BIG.as_str().as_bytes(), from_model(&total));
    let cliff_amount = (Big::from(1u32) << 799u32) / 3u32;
    let (start, cliff, end) = (T0 - 1_000, T0 + 17, T0 + 1_000_003);
    let model = Model {
        start,
        cliff,
        cliff_amount: cliff_amount.clone(),
        end,
        total: total.clone(),
        shape: Shape::Linear,
    };
    let schedule = Schedule {
        start,
        cliff,
        cliff_amount: from_model(&cliff_amount),
        end,
        curve: Curve::Linear,
    };
    let mut payment = ManagedVec::new();
    payment.push(Payment::new(
        token(BIG),
        0,
        NonZeroBigUint::new_or_panic(from_model(&total)),
    ));
    let id = create(
        &mut f,
        CREATOR,
        ALICE,
        from_model(&total),
        schedule,
        true,
        payment,
    );
    f.world
        .check_account(SC)
        .esdt_balance(BIG, from_model(&total));

    let mut claimed = Big::from(0u32);
    for now in [T0 + 16, cliff, cliff + 1, T0 + 333_333, T0 + 999_999] {
        f.set_time(now);
        let due = model.vested(now) - &claimed;
        assert_eq!(to_model(&f.view(id).claimable), due, "at {now}");
        if due > Big::from(0u32) {
            f.claim(ALICE, &[id]);
            claimed += &due;
        }
        f.world
            .check_account(ALICE)
            .esdt_balance(BIG, from_model(&claimed));
    }

    // Cancelled three seconds before the end: the creator gets the rest.
    let cancelled_at = end - 3;
    f.set_time(cancelled_at);
    f.cancel(CREATOR, &[id]);
    let frozen = model.vested(cancelled_at);
    f.world
        .check_account(CREATOR)
        .esdt_balance(BIG, from_model(&(&total - &frozen)));
    f.set_time(end + 100);
    f.claim(ALICE, &[id]);
    f.world
        .check_account(ALICE)
        .esdt_balance(BIG, from_model(&frozen));
    f.world.check_account(SC).esdt_balance(BIG, big(0));
    let totals = f.totals(token(BIG));
    assert_eq!(to_model(&totals.deposited), total);
    assert_eq!(to_model(&totals.claimed), frozen);
    assert_eq!(to_model(&totals.refunded), &total - &frozen);
    assert_eq!(surplus(&mut f, token(BIG)), big(0));
    assert_eq!(deficit(&mut f, token(BIG)), big(0));
}
