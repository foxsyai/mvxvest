//! Sixth audit (keys): the schedule maths over random shapes built from the
//! edges the golden vectors leave out: a start at 0, no duration at all (a
//! time lock), a cliff at the start or at the end, a cliff amount of nothing
//! or of everything, one unit, 3e38 units, 30 years, an interval of one second
//! or of the whole duration, tranches at the start, before the cliff and 120
//! of them. Every test here passes: checked sound.
//!
//! For each valid schedule, at its own edges and one second either side:
//! nothing before the cliff, everything from the end, never less than a moment
//! earlier, never more than the total, and `next_release` names the very next
//! second at which the vested amount grows and by how much. For each broken
//! schedule: `validate` refuses it.
//!
//! With `AUDIT6_KEYS_FUZZ_OUT=<file>` the cases and the contract's answers are
//! also written there as JSON, to run the dApp's port against them.

use multiversx_sc::types::{BigUint, ManagedVec};
use multiversx_sc_scenario::api::StaticApi;
use mvxvest::schedule::{Curve, MAX_TRANCHES, Schedule, Tranche};
use std::fmt::Write;

type Api = StaticApi;

const THIRTY_YEARS: u64 = 30 * 365 * 86_400;

/// xorshift64*: the same cases on every run.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
    fn wide(&mut self) -> u128 {
        (u128::from(self.next()) << 64) | u128::from(self.next())
    }
    fn total(&mut self) -> u128 {
        match self.below(8) {
            0 => 1,
            1 => 2,
            2 => 1 + u128::from(self.below(1_000)),
            3 => 1 + u128::from(self.next()),
            4 => (1 + u128::from(self.below(1_000_000_000))) * 10u128.pow(18),
            5 => self.wide() % 10u128.pow(30) + 1,
            6 => u128::MAX / 2 + self.wide() % (u128::MAX / 4),
            _ => 119 + u128::from(self.below(4)),
        }
    }
}

/// A schedule in plain numbers, turned into the contract's type when needed.
#[derive(Clone, Debug)]
struct Plain {
    total: u128,
    start: u64,
    cliff: u64,
    cliff_amount: u128,
    end: u64,
    curve: PlainCurve,
}

#[derive(Clone, Debug)]
enum PlainCurve {
    Linear,
    Stepped(u64),
    Tranches(Vec<(u64, u128)>),
}

fn big(value: u128) -> BigUint<Api> {
    BigUint::from(value)
}

fn number(value: &BigUint<Api>) -> u128 {
    let bytes = value.to_bytes_be();
    assert!(bytes.len() <= 16, "above u128");
    let mut out = 0u128;
    for byte in bytes.as_slice() {
        out = (out << 8) | u128::from(*byte);
    }
    out
}

impl Plain {
    fn schedule(&self) -> Schedule<Api> {
        Schedule {
            start: self.start,
            cliff: self.cliff,
            cliff_amount: big(self.cliff_amount),
            end: self.end,
            curve: match &self.curve {
                PlainCurve::Linear => Curve::Linear,
                PlainCurve::Stepped(interval) => Curve::Stepped {
                    interval: *interval,
                },
                PlainCurve::Tranches(list) => {
                    let mut tranches = ManagedVec::new();
                    for (time, amount) in list {
                        tranches.push(Tranche {
                            time: *time,
                            amount: big(*amount),
                        });
                    }
                    Curve::Tranches(tranches)
                }
            },
        }
    }

    fn json(&self) -> String {
        let curve = match &self.curve {
            PlainCurve::Linear => "{\"kind\":\"linear\"}".to_string(),
            PlainCurve::Stepped(interval) => {
                format!("{{\"kind\":\"stepped\",\"interval\":{interval}}}")
            }
            PlainCurve::Tranches(list) => {
                let items: Vec<String> = list
                    .iter()
                    .map(|(time, amount)| format!("{{\"time\":{time},\"amount\":\"{amount}\"}}"))
                    .collect();
                format!(
                    "{{\"kind\":\"tranches\",\"tranches\":[{}]}}",
                    items.join(",")
                )
            }
        };
        format!(
            "\"total\":\"{}\",\"schedule\":{{\"start\":{},\"cliff\":{},\"cliffAmount\":\"{}\",\"end\":{},\"curve\":{}}}",
            self.total, self.start, self.cliff, self.cliff_amount, self.end, curve
        )
    }
}

/// A valid schedule, drawn from the edges.
fn valid(rng: &mut Rng) -> Plain {
    let start = match rng.below(5) {
        0 => 0,
        1 => 1,
        2 => rng.below(1_000),
        3 => 1_600_000_000 + rng.below(400_000_000),
        _ => 1_796_000_000 + rng.below(THIRTY_YEARS),
    };
    let duration = match rng.below(8) {
        0 => 0,
        1 => 1,
        2 => 2,
        3 => 1 + rng.below(1_000),
        4 => 1 + rng.below(30 * 86_400),
        5 => THIRTY_YEARS,
        6 => 12 * 30 * 86_400,
        _ => 1 + rng.below(THIRTY_YEARS),
    };
    let end = start + duration;
    let cliff = match rng.below(5) {
        0 => start,
        1 => end,
        2 => start + duration.min(1),
        3 => end - duration.min(1),
        _ => start + rng.below(duration + 1),
    };
    let total = rng.total();
    let cliff_amount = match rng.below(6) {
        0 => 0,
        1 => total,
        2 => 1,
        3 => total - 1,
        4 => total / (1 + u128::from(rng.below(10))),
        _ => rng.wide() % (total + 1),
    };
    let rest = total - cliff_amount;
    let mut kind = rng.below(3);
    // A stepped curve needs a duration, tranches need something to release.
    if kind == 1 && duration == 0 {
        kind = 0;
    }
    if kind == 2 && rest == 0 {
        kind = 0;
    }
    let curve = match kind {
        0 => PlainCurve::Linear,
        1 => PlainCurve::Stepped(match rng.below(6) {
            0 => 1,
            1 => duration,
            2 => (duration - 1).max(1),
            3 => duration.div_ceil(2),
            4 => (duration / (1 + rng.below(40))).max(1),
            _ => 1 + rng.below(duration),
        }),
        _ => {
            let most = (MAX_TRANCHES as u128)
                .min(rest)
                .min(u128::from(duration) + 1) as u64;
            let count = match rng.below(4) {
                0 => 1,
                1 => most,
                2 => most.min(2),
                _ => 1 + rng.below(most),
            };
            // Strictly increasing times from `start` on, the last at `end`.
            let mut times: Vec<u64> = Vec::new();
            if count > 1 {
                if rng.below(2) == 0 {
                    times.push(start);
                }
                while (times.len() as u64) < count - 1 {
                    times.push(start + rng.below(duration));
                    times.sort();
                    times.dedup();
                }
            }
            times.truncate((count - 1) as usize);
            times.push(end);
            let n = times.len() as u128;
            let mut left = rest;
            let mut list = Vec::new();
            for (i, time) in times.iter().enumerate() {
                let after = n - 1 - i as u128;
                let amount = if after == 0 {
                    left
                } else {
                    // At least one unit for each tranche still to come.
                    1 + rng.wide() % (left - after).min(1 + rest / n * 2)
                };
                left -= amount;
                list.push((*time, amount));
            }
            PlainCurve::Tranches(list)
        }
    };
    Plain {
        total,
        start,
        cliff,
        cliff_amount,
        end,
        curve,
    }
}

/// The moments worth asking about: every edge and one second either side.
fn moments(plain: &Plain, rng: &mut Rng) -> Vec<u64> {
    let mut times = vec![0, u64::from(u32::MAX), plain.end + THIRTY_YEARS];
    let mut around = |t: u64| {
        times.push(t.saturating_sub(1));
        times.push(t);
        times.push(t + 1);
    };
    around(plain.start);
    around(plain.cliff);
    around(plain.end);
    let duration = plain.end - plain.start;
    match &plain.curve {
        PlainCurve::Linear => {}
        PlainCurve::Stepped(interval) => {
            let steps = duration.div_ceil(*interval);
            for step in [
                1,
                2,
                steps / 2,
                steps.saturating_sub(1),
                steps,
                rng.below(steps + 1),
            ] {
                around(plain.start + step * interval);
            }
        }
        PlainCurve::Tranches(list) => {
            for i in [
                0,
                1,
                list.len() / 2,
                list.len() - 1,
                rng.below(list.len() as u64) as usize,
            ] {
                if let Some((time, _)) = list.get(i) {
                    around(*time);
                }
            }
        }
    }
    for _ in 0..6 {
        times.push(plain.start.saturating_sub(10) + rng.below(duration + 20));
    }
    times.sort();
    times.dedup();
    times
}

/// A valid schedule broken in one or two ways, and nothing else.
fn broken(rng: &mut Rng) -> Plain {
    loop {
        let mut plain = valid(rng);
        let mut changed = false;
        for _ in 0..1 + rng.below(2) {
            let duration = plain.end - plain.start;
            match rng.below(13) {
                0 => {
                    plain.total = 0;
                    changed = true;
                }
                1 if plain.start > 0 => {
                    plain.cliff = plain.start - 1;
                    changed = true;
                }
                2 => {
                    plain.cliff = plain.end + 1;
                    changed = true;
                }
                3 => {
                    plain.cliff_amount = plain.total + 1;
                    changed = true;
                }
                4 => {
                    plain.curve = PlainCurve::Stepped(0);
                    changed = true;
                }
                5 => {
                    plain.curve = PlainCurve::Stepped(duration + 1);
                    changed = true;
                }
                6 => {
                    plain.curve = PlainCurve::Tranches(Vec::new());
                    changed = true;
                }
                7 => {
                    let list: Vec<(u64, u128)> = (0..=MAX_TRANCHES as u64)
                        .map(|i| (plain.start + i, 1))
                        .collect();
                    plain.curve = PlainCurve::Tranches(list);
                    changed = true;
                }
                kind => {
                    if let PlainCurve::Tranches(list) = &mut plain.curve {
                        if list.is_empty() {
                            continue;
                        }
                        let i = rng.below(list.len() as u64) as usize;
                        match kind {
                            8 => list[i].1 = 0,
                            9 if plain.start > 0 => list[i].0 = plain.start - 1,
                            10 if list.len() > 1 => {
                                let j = (i + 1) % list.len();
                                list[i].0 = list[j].0;
                            }
                            11 => {
                                let last = list.len() - 1;
                                list[last].0 += 1;
                            }
                            12 => list[i].1 += 1,
                            _ => continue,
                        }
                        changed = true;
                    }
                }
            }
        }
        if changed && plain.schedule().validate(&big(plain.total)).is_err() {
            return plain;
        }
    }
}

#[test]
fn every_edge_of_every_shape() {
    let mut rng = Rng(0x6175_6469_7436_6b79);
    let mut out = String::from("[\n");
    let mut samples_checked = 0u64;
    let mut shapes = [0u32; 3];
    for case in 0..6_000 {
        let plain = valid(&mut rng);
        let schedule = plain.schedule();
        assert_eq!(
            schedule.validate(&big(plain.total)),
            Ok(()),
            "case {case}: {plain:?}"
        );
        shapes[match plain.curve {
            PlainCurve::Linear => 0,
            PlainCurve::Stepped(_) => 1,
            PlainCurve::Tranches(_) => 2,
        }] += 1;
        let total = big(plain.total);
        let vested_at = |t: u64| number(&schedule.vested_at(&total, t));
        let mut samples = String::new();
        let mut before = 0u128;
        for (i, t) in moments(&plain, &mut rng).into_iter().enumerate() {
            let vested = vested_at(t);
            let context = || format!("case {case} at {t}: {plain:?}");
            if t < plain.cliff {
                assert_eq!(vested, 0, "before the cliff, {}", context());
            }
            if t >= plain.end {
                assert_eq!(vested, plain.total, "from the end, {}", context());
            }
            assert!(vested <= plain.total, "above the total, {}", context());
            assert!(
                vested >= before,
                "less than a moment earlier, {}",
                context()
            );
            before = vested;
            let next = schedule
                .next_release(&total, t)
                .map(|(at, amount)| (at, number(&amount)));
            match next {
                None => assert_eq!(vested, plain.total, "no next release, {}", context()),
                Some((at, amount)) => {
                    assert!(
                        at > t && at <= plain.end,
                        "next release at {at}, {}",
                        context()
                    );
                    assert!(amount > 0, "a next release of nothing, {}", context());
                    assert_eq!(vested_at(at) - vested, amount, "its amount, {}", context());
                    assert_eq!(vested_at(at - 1), vested, "growth before it, {}", context());
                }
            }
            samples_checked += 1;
            if i > 0 {
                samples.push(',');
            }
            let next = match next {
                Some((at, amount)) => format!("[{at},\"{amount}\"]"),
                None => "null".into(),
            };
            write!(
                samples,
                "{{\"t\":{t},\"vested\":\"{vested}\",\"next\":{next}}}"
            )
            .unwrap();
        }
        if case > 0 {
            out.push_str(",\n");
        }
        write!(
            out,
            "{{{},\"error\":null,\"samples\":[{samples}]}}",
            plain.json()
        )
        .unwrap();
    }
    // Every shape took a fair share of the cases.
    assert!(shapes.iter().all(|count| *count > 1_000), "{shapes:?}");
    assert!(samples_checked > 80_000, "{samples_checked}");

    let mut errors = std::collections::BTreeMap::new();
    for _ in 0..3_000 {
        let plain = broken(&mut rng);
        let error = plain.schedule().validate(&big(plain.total)).unwrap_err();
        *errors.entry(error).or_insert(0u32) += 1;
        write!(
            out,
            ",\n{{{},\"error\":\"{error}\",\"samples\":[]}}",
            plain.json()
        )
        .unwrap();
    }
    // Each of the contract's eleven schedule errors was reached.
    assert_eq!(errors.len(), 11, "{errors:?}");
    out.push_str("\n]\n");
    if let Ok(path) = std::env::var("AUDIT6_KEYS_FUZZ_OUT") {
        std::fs::write(path, out).unwrap();
    }
}
