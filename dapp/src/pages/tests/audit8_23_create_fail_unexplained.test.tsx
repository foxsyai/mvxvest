// Eighth audit, nr 23: across shards the API can call a create `fail` before it
// has the logs of its results. When a smart contract refused its claim key the
// vesting exists and its money is locked, yet an answer without the contract's
// event looked like a plain failure: the page offered the same transaction for
// signing again, which locks the money twice. A failure counts only once the
// answer shows the call itself failed; until then nothing is signed again.
//
// The refused transfer has the shape of the real devnet ones in
// chain/tests/fixtures/audit5-bounced-claim*.json: signalError in the logs of
// the result the contract sent, and a result with a return message back to it.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { outcomeOf } from 'chain/reads';
import { Create } from '../Create';

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
// The beneficiary: a smart contract that refuses the key.
const REFUSER =
  'erd1qqqqqqqqqqqqqpgqqurswpc8qurswpc8qurswpc8qurswpc8qurs49w2y5';
const TOKEN = 'TFOX-d61b09';

const sendMock = jest.fn();
let mockTx: Record<string, unknown> = {};

jest.mock('config', () => jest.requireActual('config/config.devnet'));
jest.mock('lib', () => ({
  useGetAccount: () => ({
    address: 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl'
  }),
  useGetIsLoggedIn: () => true
}));
jest.mock('chain/missing', () => ({ MISSING_AFTER_MS: 120_000 }));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com',
  fresh: async () => ({ ok: true, status: 200, json: async () => mockTx }),
  api: async (path: string) =>
    path.startsWith('/tokens/')
      ? { ticker: 'TFOX', name: 'TFOX', decimals: 0, assets: {} }
      : path.includes('/tokens?')
        ? [
            {
              identifier: 'TFOX-d61b09',
              ticker: 'TFOX',
              name: 'TFOX',
              decimals: 0,
              type: 'FungibleESDT',
              balance: '1000000'
            }
          ]
        : { balance: '1000000000000000000000' }
}));
jest.mock('chain/send', () => ({
  prepare: async (_sender: string, txs: any[]) => ({
    transactions: txs,
    problems: txs.map(() => null)
  }),
  send: (...args: unknown[]) => sendMock(...args)
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 0n,
    tokenFee: async () => 0,
    creationPaused: async () => false,
    limits: async () => ({
      maxBatch: 49,
      maxBatchCancelable: 32,
      maxTranches: 120,
      maxLabelLen: 64,
      maxHorizon: 30 * 365 * 86_400,
      maxPage: 100
    }),
    create: async (sender: string) =>
      ({ sender, data: new Uint8Array(100), gasLimit: 50_000_000n }) as any
  }
}));

const b64 = (text: string) => Buffer.from(text).toString('base64');
const signalError = (reason: string) => ({
  address: SENDER,
  identifier: 'signalError',
  topics: [b64('x'), b64(reason)]
});
const createdEvent = {
  address: CONTRACT,
  identifier: 'create',
  topics: [b64('vestingCreated'), Buffer.from([101]).toString('base64')]
};

const NOTHING_YET = { status: 'fail', sender: SENDER };
// The key's way out and back, without the log of the contract's own run.
const REFUSED_TRANSFER = [
  {
    sender: CONTRACT,
    receiver: REFUSER,
    logs: { events: [signalError('sending value to non payable contract')] }
  },
  {
    sender: REFUSER,
    receiver: CONTRACT,
    returnMessage: 'sending value to non payable contract'
  }
];
const HALF_INDEXED = { ...NOTHING_YET, results: REFUSED_TRANSFER };
const COMPLETE = {
  ...NOTHING_YET,
  results: [
    { sender: SENDER, receiver: CONTRACT, logs: { events: [createdEvent] } },
    ...REFUSED_TRANSFER
  ]
};
const HONEST_FAILURE = {
  ...NOTHING_YET,
  results: [
    {
      sender: CONTRACT,
      receiver: SENDER,
      returnMessage: 'creation is paused'
    }
  ]
};

const flush = async () => {
  for (let i = 0; i < 12; i++) await act(async () => undefined);
};
const pass = async (ms: number) => {
  for (let done = 0; done < ms; done += 3_000) {
    await act(async () => {
      jest.advanceTimersByTime(3_000);
    });
    await flush();
  }
};

beforeEach(() => {
  jest.useFakeTimers();
  mockTx = { status: 'pending' };
  sendMock.mockReset();
  sendMock.mockResolvedValue({ hashes: ['hash-1'], nextNonce: 43n });
});
afterEach(() => jest.useRealTimers());

const createOne = async () => {
  render(
    <MemoryRouter>
      <Create />
    </MemoryRouter>
  );
  await flush();
  fireEvent.change(screen.getByDisplayValue('Choose a token'), {
    target: { value: TOKEN }
  });
  fireEvent.change(screen.getByPlaceholderText('erd1... beneficiary address'), {
    target: { value: REFUSER }
  });
  fireEvent.change(screen.getByPlaceholderText(/^Amount/), {
    target: { value: '1000' }
  });
  fireEvent.click(screen.getByText('Cannot be cancelled'));
  await flush();
  fireEvent.click(screen.getByText('Check and sign'));
  await flush();
  fireEvent.click(screen.getByText('Sign in your wallet'));
  await flush();
};
const offered = () => screen.queryByText(/Sign the remaining/);

describe('a create the API calls failed before it has the logs', () => {
  it.each([
    ['no result at all', NOTHING_YET],
    ['only the refused key', HALF_INDEXED]
  ])(
    'is not offered again, and turns out created: %s',
    async (_name, first) => {
      mockTx = first;
      await createOne();
      expect(offered()).toBeNull();
      await pass(6_000);
      expect(offered()).toBeNull();

      mockTx = COMPLETE;
      await pass(3_000);
      expect(screen.getByText(/Created 1 vesting/)).toBeTruthy();
      expect(offered()).toBeNull();
      expect(sendMock).toHaveBeenCalledTimes(1);
    }
  );

  it('never explained: never offered again, says what to check, and still looks', async () => {
    mockTx = NOTHING_YET;
    await createOne();
    await pass(126_000);
    expect(offered()).toBeNull();
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/without saying why/);
    expect(text).toMatch(/could create the same vestings twice/);
    // The network has seen it: nothing here may say it has not.
    expect(text).not.toMatch(/not (been )?seen on the network/);
    expect(screen.getByText(/Download the lines not created/)).toBeTruthy();

    mockTx = COMPLETE;
    await pass(6_000);
    expect(screen.getByText(/Created 1 vesting/)).toBeTruthy();
    expect(screen.queryByText(/Download the lines not created/)).toBeNull();
  });

  it('explained late: the real failure can be signed again', async () => {
    mockTx = NOTHING_YET;
    await createOne();
    await pass(126_000);
    mockTx = HONEST_FAILURE;
    await pass(6_000);
    expect(screen.getByText('Sign the remaining 1')).toBeTruthy();
  });
});

describe('a failure the answer explains', () => {
  it.each([
    ['the contract refused it (another shard)', HONEST_FAILURE],
    [
      'the contract refused it (same shard)',
      { ...NOTHING_YET, logs: { events: [signalError('creation is paused')] } }
    ]
  ])('can be signed again at once: %s', async (_name, tx) => {
    mockTx = tx;
    await createOne();
    expect(screen.getByText('Sign the remaining 1')).toBeTruthy();
    await expect(outcomeOf('hash-1')).resolves.toEqual({
      status: 'fail',
      reason: 'creation is paused'
    });
  });
});
