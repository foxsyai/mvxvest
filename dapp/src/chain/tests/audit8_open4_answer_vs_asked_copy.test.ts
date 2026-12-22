// Eighth audit, open point 4: the wallet's answer was compared with objects read
// after signing. send() hands its Transaction objects to the provider and then
// compares the answer with those same objects. The gas limits and prices were
// copied before signing; the sender, receiver, amount, data and chain were not.
// A provider that changes the asked transactions in place and hands them back
// made every answer equal to "what was asked", so the check let it through.
// Compared now with copies taken before the wallet saw them.

import { Address, Transaction } from '@multiversx/sdk-core';
import { send } from '../send';

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
const OTHER = 'erd1qqqqqqqqqqqqqpgqqurswpc8qurswpc8qurswpc8qurswpc8qurs49w2y5';

const postMock = jest.fn();
const mockNonce = jest.fn();
const mockWallet: { current: any } = { current: null };

jest.mock('../network', () => ({
  api: async () => ({}),
  forget: () => undefined,
  networkProvider: {}
}));
jest.mock(
  '@multiversx/sdk-dapp/out/store/actions/account/accountActions',
  () => ({ setAccountNonce: (nonce: number) => mockNonce(nonce) })
);
jest.mock('axios', () => {
  const instance = {
    post: (...args: unknown[]) => postMock(...args),
    get: async () => ({ data: {} }),
    create: () => instance,
    isAxiosError: () => true,
    defaults: { headers: { common: {} } },
    interceptors: {
      request: { use: () => 0, eject: () => undefined },
      response: { use: () => 0, eject: () => undefined }
    }
  };
  return { __esModule: true, default: instance, ...instance };
});
jest.mock('lib', () => ({
  getAccountProvider: () => mockWallet.current,
  TransactionManager: jest.requireActual(
    '@multiversx/sdk-dapp/out/managers/TransactionManager/TransactionManager'
  ).TransactionManager
}));

/** A claim as asked: one key back to the contract through the reader's account. */
const claim = () =>
  new Transaction({
    sender: Address.newFromBech32(SENDER),
    receiver: Address.newFromBech32(SENDER),
    value: 0n,
    gasLimit: 6_000_000n,
    gasPrice: 1_000_000_000n,
    chainID: 'D',
    nonce: 42n,
    data: new TextEncoder().encode(
      `ESDTNFTTransfer@564553544b45592d386632313763@02ef@01@${Address.newFromBech32(CONTRACT).toHex()}@636c61696d`
    )
  });

const CHANGES: [string, (tx: Transaction) => void, RegExp][] = [
  [
    'the sender',
    (tx) => {
      tx.sender = Address.newFromBech32(OTHER);
    },
    /another sender/
  ],
  [
    'the receiver',
    (tx) => {
      tx.receiver = Address.newFromBech32(OTHER);
    },
    /another receiver/
  ],
  [
    'the amount',
    (tx) => {
      tx.value = 1_000_000_000_000_000_000n;
    },
    /another amount/
  ],
  [
    'the data',
    (tx) => {
      tx.data = new TextEncoder().encode('ESDTNFTTransfer@00');
    },
    /other data/
  ],
  [
    'the chain',
    (tx) => {
      tx.chainID = '1';
    },
    /another chain/
  ]
];

beforeEach(() => {
  postMock.mockReset();
  mockNonce.mockReset();
});

describe('the answer is compared with what was asked before the wallet saw it', () => {
  it.each(CHANGES)(
    'a wallet that changes %s of the asked transaction in place is refused',
    async (_what, change, said) => {
      mockWallet.current = {
        signTransactions: async (asked: Transaction[]) => {
          for (const tx of asked) change(tx);
          return asked;
        }
      };
      await expect(send([claim()], 'Claim')).rejects.toThrow(said);
      expect(postMock).not.toHaveBeenCalled();
    }
  );

  it.each(CHANGES)(
    'a wallet that hands back a changed copy (%s) is refused, as before',
    async (_what, change, said) => {
      mockWallet.current = {
        signTransactions: async (asked: Transaction[]) =>
          asked.map((tx) => {
            const copy = Transaction.newFromPlainObject(tx.toPlainObject());
            change(copy);
            return copy;
          })
      };
      await expect(send([claim()], 'Claim')).rejects.toThrow(said);
      expect(postMock).not.toHaveBeenCalled();
    }
  );
});
