// Sixth audit, A6-PRO-02, the fix: where the network's cost estimate answers
// "nil vm output" (it could not follow the EGLD fee into the owner's shard),
// prepare() runs the network's simulation instead, from the builder's
// measured budget. It shows a refusal only when the simulation fails. The
// limit stays between 1.2 and about 1.5 times the need.

import {
  Address,
  ErrEstimateTransactionCost,
  Transaction
} from '@multiversx/sdk-core';
import { creationGas } from 'vesting/batches';
import { EGLD, VestingClient } from 'vesting/client';
import { prepare } from '../send';

const CREATOR =
  'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
const GUARDIAN =
  'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';

const mockEstimate = jest.fn();
const mockSimulate = jest.fn();
const mockAccount = { guarded: false };

jest.mock('../network', () => ({
  api: async () =>
    mockAccount.guarded
      ? {
          isGuarded: true,
          activeGuardianAddress:
            'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u'
        }
      : { isGuarded: false },
  forget: () => undefined,
  networkProvider: {
    getAccount: async () => ({ nonce: 42n }),
    estimateTransactionCost: (tx: unknown) => mockEstimate(tx),
    simulateTransaction: (tx: unknown) => mockSimulate(tx)
  }
}));
jest.mock('../missing', () => ({
  MISSING_AFTER_MS: 120_000,
  lostSend: async () => undefined
}));
jest.mock(
  '@multiversx/sdk-dapp/out/store/actions/account/accountActions',
  () => ({ setAccountNonce: () => undefined })
);
jest.mock('lib', () => ({
  getAccountProvider: () => ({}),
  TransactionManager: { getInstance: () => ({}) }
}));

/** An EGLD creation as the builder hands it over: its measured budget in gasLimit. */
const creation = (measured: bigint) =>
  new Transaction({
    sender: Address.newFromBech32(CREATOR),
    receiver: Address.newFromBech32(CONTRACT),
    value: 110_010_000_000_000_000n,
    gasLimit: measured,
    chainID: 'D',
    nonce: 0n,
    data: new TextEncoder().encode('createBatch@@@')
  });

/** The gateway in one shard: success when the limit covers `need`, "user error" below. */
const oneShard = (need: bigint) => async (tx: Transaction) => ({
  raw:
    tx.gasLimit >= need
      ? { status: 'success' }
      : { status: 'fail', failReason: 'user error' }
});

const nilVmOutput = () =>
  mockEstimate.mockRejectedValue(
    new ErrEstimateTransactionCost('nil vm output')
  );

const probes = () =>
  mockSimulate.mock.calls.map(([tx]: [Transaction]) => tx.gasLimit);

beforeEach(() => {
  mockEstimate.mockReset();
  mockSimulate.mockReset();
  mockAccount.guarded = false;
});

describe('A6-PRO-02 fix: the simulation stands in for an estimate that cannot follow', () => {
  it('starts from the measured budget of a batch of 49 and fits the limit within 1.2 to 1.5 times the need', async () => {
    const need = 310_021_392n; // 49 plain vestings, devnet, 5 Dec 2026
    const measured = creationGas(49, false, 0);
    nilVmOutput();
    mockSimulate.mockImplementation(oneShard(need));
    const { problems, transactions } = await prepare(CREATOR, [
      creation(measured)
    ]);
    expect(problems).toEqual([null]);
    expect(probes()[0]).toBe(measured);
    // Two runs: the measured budget fails, a quarter more runs.
    expect(probes()).toHaveLength(2);
    const limit = transactions[0].gasLimit;
    expect(limit).toBeGreaterThanOrEqual((need * 12n) / 10n);
    expect(limit).toBeLessThanOrEqual((need * 15n) / 10n);
  });

  it('steps down from a budget that runs and keeps the limit within 1.5 times the need', async () => {
    const need = 136_621_397n; // one create of 120 tranches
    nilVmOutput();
    mockSimulate.mockImplementation(oneShard(need));
    const { problems, transactions } = await prepare(CREATOR, [
      creation(creationGas(1, false, 120))
    ]);
    expect(problems).toEqual([null]);
    const limit = transactions[0].gasLimit;
    expect(limit).toBeGreaterThanOrEqual((need * 12n) / 10n);
    expect(limit).toBeLessThanOrEqual((need * 15n) / 10n);
  });

  it('without a measured budget it starts from the measured create', async () => {
    const need = 11_450_683n;
    nilVmOutput();
    mockSimulate.mockImplementation(oneShard(need));
    const { problems, transactions } = await prepare(CREATOR, [creation(0n)]);
    expect(problems).toEqual([null]);
    expect(probes()[0]).toBe(12_450_000n);
    expect(transactions[0].gasLimit).toBeLessThanOrEqual((need * 15n) / 10n);
  });

  it('a budget far too low: the cap runs, the gap is halved until the limit is within 1.5 times the need', async () => {
    const need = 310_021_392n;
    nilVmOutput();
    mockSimulate.mockImplementation(oneShard(need));
    const { problems, transactions } = await prepare(CREATOR, [creation(0n)]);
    expect(problems).toEqual([null]);
    expect(probes().length).toBeLessThanOrEqual(8);
    const limit = transactions[0].gasLimit;
    expect(limit).toBeGreaterThanOrEqual((need * 12n) / 10n);
    expect(limit).toBeLessThanOrEqual((need * 15n) / 10n);
  });

  it('a simulation that fails at every budget up to the cap is a refusal, never a pass', async () => {
    nilVmOutput();
    mockSimulate.mockResolvedValue({
      raw: { status: 'fail', failReason: 'user error' }
    });
    const { problems } = await prepare(CREATOR, [
      creation(creationGas(1, false, 0))
    ]);
    expect(problems[0]).toMatch(/simulation does not run it/);
    expect(problems[0]).toMatch(/600,000,000 gas \(user error\)/);
    // The measured budget, a quarter more, then the cap: three runs.
    expect(probes()).toEqual([
      12_450_000n,
      (12_450_000n * 5n) / 4n,
      600_000_000n
    ]);
  });

  it('across shards both results must succeed', async () => {
    const need = 12_000_000n;
    nilVmOutput();
    mockSimulate.mockImplementation(async (tx: Transaction) => ({
      raw: {
        senderShard: { status: 'success' },
        receiverShard:
          tx.gasLimit >= need
            ? { status: 'success' }
            : { status: 'fail', failReason: 'user error' }
      }
    }));
    const { problems, transactions } = await prepare(CREATOR, [
      creation(creationGas(1, false, 0))
    ]);
    expect(problems).toEqual([null]);
    expect(transactions[0].gasLimit).toBeGreaterThanOrEqual((need * 12n) / 10n);

    mockSimulate.mockReset();
    mockSimulate.mockResolvedValue({
      raw: {
        senderShard: { status: 'success' },
        receiverShard: { status: 'fail', failReason: 'user error' }
      }
    });
    const refused = await prepare(CREATOR, [
      creation(creationGas(1, false, 0))
    ]);
    expect(refused.problems[0]).toMatch(/simulation does not run it/);
  });

  it('an answer without a status is "could not check", neither a pass nor a refusal', async () => {
    nilVmOutput();
    mockSimulate.mockResolvedValue({ raw: {} });
    await expect(
      prepare(CREATOR, [creation(creationGas(1, false, 0))])
    ).rejects.toThrow(/could not check this right now/);
  });

  it('a simulation that keeps being rate limited is "could not check", asked three times', async () => {
    nilVmOutput();
    mockSimulate.mockRejectedValue(
      new Error('Request failed with status code 429')
    );
    await expect(
      prepare(CREATOR, [creation(creationGas(1, false, 0))])
    ).rejects.toThrow(/could not check this right now/);
    expect(mockSimulate).toHaveBeenCalledTimes(3);
  });

  it('a simulation the API refuses outright is a refusal in its words', async () => {
    nilVmOutput();
    mockSimulate.mockRejectedValue(
      new Error('transaction generation failed: insufficient funds')
    );
    const { problems } = await prepare(CREATOR, [
      creation(creationGas(1, false, 0))
    ]);
    expect(problems[0]).toMatch(/insufficient funds/);
  });

  it('a guarded account: each run names the guardian with a placeholder signature, the limit gets the extra gas, the real transaction stays unsigned', async () => {
    const need = 11_450_683n;
    mockAccount.guarded = true;
    nilVmOutput();
    mockSimulate.mockImplementation(oneShard(need));
    const { problems, transactions } = await prepare(CREATOR, [
      creation(creationGas(1, false, 0))
    ]);
    expect(problems).toEqual([null]);
    for (const [probe] of mockSimulate.mock.calls as [Transaction][]) {
      expect(probe.guardian.toBech32()).toBe(GUARDIAN);
      expect(probe.guardianSignature).toHaveLength(64);
      expect(probe.signature).toHaveLength(64);
    }
    expect(transactions[0].signature).toHaveLength(0);
    expect(transactions[0].guardianSignature).toHaveLength(0);
    expect(transactions[0].gasLimit).toBe((12_450_000n * 6n) / 5n + 50_000n);
  });

  it('other words from the estimate stay a refusal and run no simulation', async () => {
    mockEstimate.mockRejectedValue(
      new ErrEstimateTransactionCost('user error: creation is paused')
    );
    const { problems } = await prepare(CREATOR, [
      creation(creationGas(1, false, 0))
    ]);
    expect(problems).toEqual(['creation is paused']);
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  it('an EGLD createBatch from the builder: its measured budget starts the search and it can be signed', async () => {
    // The batch pays the 0.1% to the owner through the same function as
    // create (A6-PRO-02); 49 plain vestings need 310,021,392 gas (devnet).
    const need = 310_021_392n;
    const client = new VestingClient(CONTRACT, {} as any, 'D');
    const entries = Array.from({ length: 49 }, () => ({
      beneficiary: GUARDIAN,
      total: 10n ** 16n,
      schedule: {
        start: 1_800_000_000,
        cliff: 1_800_000_000,
        cliffAmount: 0n,
        end: 1_900_000_000,
        curve: { kind: 'linear' as const }
      }
    }));
    const batch = await client.createBatch(
      CREATOR,
      EGLD,
      entries,
      false,
      '',
      10n ** 17n,
      10
    );
    expect(batch.gasLimit).toBe(creationGas(49, false, 0));
    nilVmOutput();
    mockSimulate.mockImplementation(oneShard(need));
    const { problems, transactions } = await prepare(CREATOR, [batch]);
    expect(problems).toEqual([null]);
    expect(probes()[0]).toBe(creationGas(49, false, 0));
    expect(probes()).toHaveLength(2);
    const limit = transactions[0].gasLimit;
    expect(limit).toBeGreaterThanOrEqual((need * 12n) / 10n);
    expect(limit).toBeLessThanOrEqual((need * 15n) / 10n);
    // Every run is the batch itself: same receiver, value and data.
    for (const [probe] of mockSimulate.mock.calls as [Transaction][]) {
      expect(probe.receiver.toBech32()).toBe(CONTRACT);
      expect(probe.value).toBe(batch.value);
      expect(Buffer.from(probe.data)).toEqual(Buffer.from(batch.data));
    }
  });
});
