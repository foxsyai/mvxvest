// Sixth audit (keys): the dApp's port of the vesting maths against the
// contract's own answers for 9,000 schedules built from the edges the golden
// vectors leave out (contracts/vesting/tests/audit6_keys_schedule_fuzz.rs):
// what has vested and the next release at every edge of 6,000 valid ones, and
// the contract's refusal, word for word, of 3,000 broken ones.
//
// The cases are 10 MB, so they are not kept in the repository. To run it, with
// a file of your own that you delete afterwards:
//
//   AUDIT6_KEYS_FUZZ_OUT=<file> cargo test -p mvxvest --test audit6_keys_schedule_fuzz
//   cd dapp && AUDIT6_KEYS_FUZZ_IN=<file> npx jest src/vesting/tests/audit6_keys_schedule_fuzz.test.ts
//
// Without AUDIT6_KEYS_FUZZ_IN the tests are skipped.

import { readFileSync } from 'fs';
import {
  Curve,
  nextRelease,
  Schedule,
  validateSchedule,
  vestedAt
} from '../schedule';

interface RawCurve {
  kind: 'linear' | 'stepped' | 'tranches';
  interval?: number;
  tranches?: { time: number; amount: string }[];
}
interface RawCase {
  total: string;
  schedule: {
    start: number;
    cliff: number;
    cliffAmount: string;
    end: number;
    curve: RawCurve;
  };
  error: string | null;
  samples: { t: number; vested: string; next: [number, string] | null }[];
}

const toCurve = (raw: RawCurve): Curve => {
  if (raw.kind === 'linear') return { kind: 'linear' };
  if (raw.kind === 'stepped')
    return { kind: 'stepped', interval: raw.interval! };
  return {
    kind: 'tranches',
    tranches: raw.tranches!.map((tranche) => ({
      time: tranche.time,
      amount: BigInt(tranche.amount)
    }))
  };
};
const toSchedule = (raw: RawCase): Schedule => ({
  start: raw.schedule.start,
  cliff: raw.schedule.cliff,
  cliffAmount: BigInt(raw.schedule.cliffAmount),
  end: raw.schedule.end,
  curve: toCurve(raw.schedule.curve)
});

const file = process.env.AUDIT6_KEYS_FUZZ_IN;
const cases: RawCase[] = file ? JSON.parse(readFileSync(file, 'utf8')) : [];

(file ? describe : describe.skip)(
  "the dApp's schedule maths against the contract's, at every edge",
  () => {
    it('has the cases', () => {
      expect(cases.filter((raw) => raw.error === null)).toHaveLength(6_000);
      expect(cases.filter((raw) => raw.error !== null)).toHaveLength(3_000);
    });

    it('accepts what the contract accepts and refuses the rest in its words', () => {
      const different = cases
        .map((raw, index) => ({
          index,
          contract: raw.error,
          dapp: validateSchedule(toSchedule(raw), BigInt(raw.total))
        }))
        .filter(({ contract, dapp }) => contract !== dapp);
      expect(different).toEqual([]);
    });

    it('vests the same amount at every moment', () => {
      const different: unknown[] = [];
      let moments = 0;
      cases.forEach((raw, index) => {
        if (raw.error !== null) return;
        const schedule = toSchedule(raw);
        const total = BigInt(raw.total);
        for (const sample of raw.samples) {
          moments++;
          const vested = vestedAt(schedule, total, sample.t).toString();
          if (vested !== sample.vested && different.length < 5)
            different.push({
              index,
              t: sample.t,
              contract: sample.vested,
              vested
            });
        }
      });
      expect(different).toEqual([]);
      expect(moments).toBeGreaterThan(80_000);
    });

    it('names the same next release at every moment', () => {
      const different: unknown[] = [];
      cases.forEach((raw, index) => {
        if (raw.error !== null) return;
        const schedule = toSchedule(raw);
        const total = BigInt(raw.total);
        for (const sample of raw.samples) {
          const next = nextRelease(schedule, total, sample.t);
          const mine = next ? [next[0], next[1].toString()] : null;
          if (
            JSON.stringify(mine) !== JSON.stringify(sample.next) &&
            different.length < 5
          )
            different.push({ index, t: sample.t, contract: sample.next, mine });
        }
      });
      expect(different).toEqual([]);
    });
  }
);
