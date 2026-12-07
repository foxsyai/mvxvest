// Second audit: the scripts that create vestings through the dApp's own
// client (scripts/src). `VestingClient.create` and `createBatch` take the
// token fee rate as an optional last argument that defaults to 0, so a
// caller that does not pass it silently builds a version 1 payment. Against
// version 2 with a fee set (devnet since 13 Oct 2026: 10 bps) the contract
// refuses it ("payment must equal the vested total plus the fee").
//
// scripts/src/csv120.ts (the milestone 2 check of 120 vestings from a CSV)
// reads the limits and the EGLD fee, but not the token fee, and calls
// createBatch without it. scripts/src/v2-batches.ts does it right.

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { VestingClient } from '../client';
import { tokenFeeOfAll } from '../fees';

const scripts = join(__dirname, '..', '..', '..', '..', 'scripts', 'src');
const source = (name: string) => readFileSync(join(scripts, name), 'utf8');

/** The arguments of each `client.createBatch(` call in a script's source. */
const batchCalls = (text: string) =>
  [...text.matchAll(/client\.createBatch\(([^;]*?)\);/gs)].map((match) =>
    match[1].split(',').map((part) => part.trim())
  );

describe('scripts creating vestings through the dApp client', () => {
  it('csv120.ts reads the token fee and pays it, as v2-batches.ts does', () => {
    const text = source('csv120.ts');
    expect(text).toMatch(/client\.tokenFee\(\)/);
    for (const args of batchCalls(text)) {
      // sender, token, entries, cancelable, label, EGLD fee, token fee bps
      expect(args).toHaveLength(7);
    }
  });

  it('safe: v2-batches.ts reads the token fee and pays it', () => {
    const text = source('v2-batches.ts');
    expect(text).toMatch(/client\.tokenFee\(\)/);
    for (const args of batchCalls(text)) expect(args).toHaveLength(7);
  });

  it('safe: what a call without the rate builds is a version 1 payment, short of the fee', async () => {
    const client = new VestingClient(
      'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp',
      {} as any,
      'D'
    );
    const beneficiary =
      'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx';
    const entries = Array.from({ length: 3 }, (_, i) => ({
      beneficiary,
      total: (100n + BigInt(i)) * 10n ** 18n + 5n * 10n ** 15n,
      schedule: {
        start: 1_800_000_000,
        cliff: 1_800_000_000,
        cliffAmount: 0n,
        end: 1_800_086_400,
        curve: { kind: 'linear' as const }
      }
    }));
    const sender =
      'erd16pe79ay2m6g7ap9vpshvvqaqc3ayplwuqw0rkwj2gqvv0egn0wjsyzvjwd';
    // As csv120.ts called it, without the rate (now a required argument:
    // a caller that pays no token fee has to say 0).
    const tx = await client.createBatch(
      sender,
      'TFOX-d61b09',
      entries,
      true,
      'csv 120',
      0n,
      0
    );
    const parts = new TextDecoder().decode(tx.data).split('@');
    const sum = entries.reduce((total, entry) => total + entry.total, 0n);
    expect(parts[0]).toBe('ESDTTransfer');
    expect(BigInt(`0x${parts[2]}`)).toBe(sum);
    // Devnet's contract (10 bps) wants more: the call is refused.
    const owed =
      sum +
      tokenFeeOfAll(
        entries.map((entry) => entry.total),
        10
      );
    expect(owed).toBeGreaterThan(sum);
  });
});

// The scripts that build `create` or `createBatch` by hand, not through the
// client: the check above never read them. scripts/src/tester.ts paid only
// the total from version 2 (14 Oct 2026) until 7 Dec 2026, so devnet refused
// its first vesting after it had sent the tester's tokens; flow.ts paid no
// token fee and gas.ts neither fee (PR #28's review, two Lows).
describe('scripts building create by hand', () => {
  const handBuilt = readdirSync(scripts).filter(
    (name) =>
      name.endsWith('.ts') &&
      !name.endsWith('.test.ts') &&
      /function: "create(Batch)?"/.test(source(name))
  );

  /** The `create` function of a script, from its signature to its end. */
  const createOf = (text: string) => {
    const start = text.search(/async function create\(/);
    expect(start).toBeGreaterThan(-1);
    return text.slice(start, text.indexOf('\n}\n', start));
  };

  it('finds the scripts that send create or createBatch themselves', () => {
    expect(handBuilt).toEqual(
      expect.arrayContaining([
        'audit5-bounce-rehearsal.ts',
        'flow.ts',
        'gas.ts',
        'tester.ts'
      ])
    );
  });

  it('every one of them reads the token fee rate and adds the fee', () => {
    for (const name of handBuilt) {
      const text = source(name);
      expect([name, /"getTokenFee"/.test(text)]).toEqual([name, true]);
      expect([
        name,
        /tokenFeeOf(All)?\(|\* big\(bps\)\) \/ 10_000n/.test(text)
      ]).toEqual([name, true]);
    }
  });

  it('tester.ts pays the total plus its fee', () => {
    const create = createOf(source('tester.ts'));
    expect(create).toMatch(
      /amount: payment\.amount \+ tokenFeeOf\(payment\.amount/
    );
    expect(create).toMatch(/tokenTransfers:[^\n]*\[paid[,\]]/);
    expect(create).not.toMatch(/tokenTransfers:[^\n]*\[payment[,\]]/);
  });

  it('flow.ts pays the total plus its fee, for EGLD and for a token', () => {
    const create = createOf(source('flow.ts'));
    expect(create).toMatch(
      /newFromNativeAmount\(payment\.amount \+ tokenFee \+ feeAmount\)/
    );
    expect(create).toMatch(/amount: payment\.amount \+ tokenFee \}/);
    expect(create).not.toMatch(/\[payment[,\]]/);
  });

  it('gas.ts pays every creation through paid(), which adds both fees', () => {
    const text = source('gas.ts');
    expect(text).toMatch(/amount: sum \+ tokenFeeOfAll\(totals, BPS\)/);
    expect(text).toMatch(/const fees = FEE \* BigInt\(totals\.length\)/);
    const transfers = [
      ...text.matchAll(
        /function: "create(Batch)?",[^]*?tokenTransfers: ([^\n]*)/g
      )
    ].map((match) => match[2]);
    expect(transfers).toHaveLength(3);
    for (const sent of transfers) expect(sent).toMatch(/^paid\(/);
  });

  it('safe: audit5-bounce-rehearsal.ts pays the total plus its fee', () => {
    const create = createOf(source('audit5-bounce-rehearsal.ts'));
    expect(create).toMatch(/query\("getTokenFee"\)/);
    expect(create).toMatch(/amount: total \+ tokenFee \}/);
  });
});
