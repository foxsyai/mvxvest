// Sixth audit (5 Dec 2026), proto, A6-PRO-02: an EGLD vesting cannot be
// created on the site from a wallet in shard 0 or 2.
//
// The contract (shard 0) pays the 0.1% fee of an EGLD vesting to its owner (a
// multisig in shard 1) as a plain EGLD transfer, in the same transaction. The
// gateway's cost estimate follows every result of a transaction into its
// shard, and for a plain EGLD transfer the node there has nothing to run: it
// answers "nil vm output", and the gateway hands that back as the whole
// estimate, with 0 gas (mx-chain-proxy-go, process/txcost). It skips a result
// only when it lands in the sender's or the contract's shard, or carries
// tokens: so a creator in shard 1 gets a figure (11,499,901 on devnet), and a
// creator in shard 0 or 2 gets "nil vm output" for a creation the same
// gateway's simulation runs to success (it needs 11,450,683 gas).
//
// sdk-core 15.4.1 throws that text as ErrEstimateTransactionCost; prepare()
// takes anything that is not a transport failure for a refusal, and the page
// says "The network would refuse this transaction, so nothing is sent: nil vm
// output" with Sign disabled. Nothing was refused: the estimate could not
// follow the fee.
//
//   cd dapp && npx jest src/chain/tests/audit6_proto_A6-PRO-02.test.ts

import {
  Address,
  ErrEstimateTransactionCost,
  Transaction
} from '@multiversx/sdk-core';
import { prepare } from '../send';

// A devnet wallet in shard 0 and the devnet contract.
const CREATOR =
  'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';

/** What the simplest EGLD creation needs, from the gateway's own simulation (devnet, 5 Dec 2026). */
const CREATION_NEEDS = 11_450_683n;

const estimateMock = jest.fn();
// The gateway's simulation (POST /transaction/simulate), as sdk-core hands it
// back (`raw` is the gateway's result): it runs the creation when the gas
// limit covers the need and answers "fail", "user error" below it (devnet, 5
// Dec 2026: success at 14,000,000, "user error" at 10,000,000).
const simulateMock = jest.fn(async (tx: { gasLimit: bigint }) => ({
  raw:
    tx.gasLimit >= CREATION_NEEDS
      ? { status: 'success' }
      : { status: 'fail', failReason: 'user error' }
}));

jest.mock('../network', () => ({
  api: async () => ({ isGuarded: false }),
  forget: () => undefined,
  networkProvider: {
    getAccount: async () => ({ nonce: 42n }),
    estimateTransactionCost: (tx: unknown) => estimateMock(tx),
    simulateTransaction: (tx: { gasLimit: bigint }) => simulateMock(tx)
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

/** `create` of 0.01 EGLD: the total, its 0.1% and the 0.1 EGLD fee, as plain value. */
const createEgld = () =>
  new Transaction({
    sender: Address.newFromBech32(CREATOR),
    receiver: Address.newFromBech32(CONTRACT),
    value:
      10_000_000_000_000_000n + 10_000_000_000_000n + 100_000_000_000_000_000n,
    gasLimit: 0n,
    chainID: 'D',
    nonce: 0n,
    data: new TextEncoder().encode('create@00@2386f26fc10000@00@@')
  });

beforeEach(() => {
  estimateMock.mockReset();
});

describe('control: what the network says about a creation is taken as said', () => {
  it('a figure becomes the gas limit, a fifth on top', async () => {
    // A creator in shard 1, the owner's shard: the gateway gives a figure.
    estimateMock.mockResolvedValue({ gasLimit: 11_499_901n });
    const { problems, transactions } = await prepare(CREATOR, [createEgld()]);
    expect(problems).toEqual([null]);
    expect(transactions[0].gasLimit).toBe(13_799_881n);
  });

  it("the contract's refusal stays a refusal", async () => {
    // The gateway's words for a payment that is one unit off (devnet).
    estimateMock.mockRejectedValue(
      new ErrEstimateTransactionCost(
        'user error: payment must equal the vested total plus the fee'
      )
    );
    const { problems } = await prepare(CREATOR, [createEgld()]);
    expect(problems[0]).toBe(
      'payment must equal the vested total plus the fee'
    );
  });
});

describe('A6-PRO-02: "nil vm output" is the estimate failing to follow the EGLD fee, not the network refusing', () => {
  it('the creation can be signed, with gas that covers it', async () => {
    // What the gateway answers a creator in shard 0 or 2, as the SDK throws it.
    estimateMock.mockRejectedValue(
      new ErrEstimateTransactionCost('nil vm output')
    );
    const { problems, transactions } = await prepare(CREATOR, [createEgld()]);
    // Today: ['nil vm output'], which the page shows as the network's refusal.
    expect(problems).toEqual([null]);
    expect(transactions[0].gasLimit).toBeGreaterThanOrEqual(CREATION_NEEDS);
    // Not a big fixed limit either: one of more than twice what a call uses
    // is charged in full (the network's MaxGasHigherFactorAccepted is 2).
    expect(transactions[0].gasLimit).toBeLessThanOrEqual(2n * CREATION_NEEDS);
  });
});
