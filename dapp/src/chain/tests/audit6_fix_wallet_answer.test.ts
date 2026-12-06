// Sixth audit, A6-SGN-03, the fix: send() posts the wallet's answer only if it
// is the transactions asked: same sender, receiver, value, data and chain, as
// many and in the same order. What a wallet or sdk-dapp may add or move stays
// allowed (signature, version, options, guardian, a nonce moved forward).

import { Address, Transaction } from '@multiversx/sdk-core';
import { send } from '../send';

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const GUARDIAN =
  'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';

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

/** An EGLD creation as asked: value and data the page showed. */
const creation = (nonce: bigint) =>
  new Transaction({
    sender: Address.newFromBech32(SENDER),
    receiver: Address.newFromBech32(CONTRACT),
    value: 1_101_000_000_000_000_000n,
    gasLimit: 14_000_000n,
    chainID: 'D',
    nonce,
    data: new TextEncoder().encode('create@00@0de0b6b3a7640000')
  });

/** The wallet signs a copy of each, after `change`. */
const wallet = (change: (copy: Transaction, index: number) => void) => ({
  signTransactions: async (list: Transaction[]) =>
    list.map((transaction, index) => {
      const copy = Transaction.newFromPlainObject(transaction.toPlainObject());
      copy.signature = Buffer.alloc(64, 7);
      change(copy, index);
      return copy;
    })
});

const outcome = (asked: Transaction[]) =>
  send(asked, 'Create a vesting').then(
    (result) => ({ result, error: '' }),
    (error) => ({ result: null, error: String(error?.message ?? error) })
  );

beforeEach(() => {
  postMock.mockReset();
  mockNonce.mockReset();
  postMock.mockImplementation(async (_url: string, body: any) => ({
    data: { txHash: `hash-${body.nonce}` }
  }));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('A6-SGN-03 fix: the answer must be what was asked', () => {
  const refusals: [string, (copy: Transaction) => void, RegExp][] = [
    [
      'another amount',
      (copy) => (copy.value = copy.value + 1n),
      /another amount/
    ],
    [
      'other data',
      (copy) =>
        (copy.data = new TextEncoder().encode('create@00@1bc16d674ec80000')),
      /other data/
    ],
    ['another chain', (copy) => (copy.chainID = '1'), /another chain/],
    [
      'another receiver',
      (copy) => (copy.receiver = Address.newFromBech32(GUARDIAN)),
      /another receiver/
    ]
  ];
  for (const [what, change, words] of refusals) {
    it(`${what}: refused, nothing posted, the stored nonce put back`, async () => {
      mockWallet.current = wallet(change);
      const { result, error } = await outcome([creation(42n)]);
      expect(result).toBeNull();
      expect(error).toMatch(words);
      expect(error).toMatch(/nothing was sent/);
      expect(postMock).not.toHaveBeenCalled();
      expect(mockNonce).toHaveBeenCalledWith(42);
    });
  }

  it('one changed among several: the whole answer is refused, naming which', async () => {
    mockWallet.current = wallet((copy, index) => {
      if (index === 1) copy.value = 0n;
    });
    const { error } = await outcome([creation(42n), creation(43n)]);
    expect(error).toMatch(/transaction 2 with another amount/);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('more transactions than asked: refused', async () => {
    mockWallet.current = {
      signTransactions: async (list: Transaction[]) => [...list, list[0]]
    };
    const { error } = await outcome([creation(42n)]);
    expect(error).toMatch(/2 transactions where 1 was asked/);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('something that is not a transaction: refused, never posted', async () => {
    mockWallet.current = { signTransactions: async () => [{}] };
    const { error } = await outcome([creation(42n)]);
    expect(error).toMatch(/cannot be read/);
    expect(postMock).not.toHaveBeenCalled();
  });

  // Since MetaMask (mvxsafe's SNP-02 and FIN-TXB-05): the nonce may move only
  // as sdk-dapp moves it, on the transactions it was given, before the wallet
  // sees them; the gas limit only by a guardian's 50,000; the gas price up to
  // what sdk-dapp's own panel offers, thirty times the minimum
  // (metamask_wallet_answer_gas_nonce.test.ts).
  it("what a wallet or sdk-dapp may add or move is allowed: version, options, guardian, the nonce sdk-dapp set, a guardian's gas", async () => {
    mockWallet.current = {
      signTransactions: async (list: Transaction[]) => {
        list.forEach((transaction, index) => {
          transaction.nonce = 50n + BigInt(index);
        });
        return wallet((copy) => {
          copy.version = 2;
          copy.options = 3;
          copy.guardian = Address.newFromBech32(GUARDIAN);
          copy.guardianSignature = Buffer.alloc(64, 9);
          copy.gasLimit = 14_050_000n;
          copy.gasPrice = copy.gasPrice * 2n;
        }).signTransactions(list);
      }
    };
    const { result } = await outcome([creation(42n), creation(43n)]);
    expect(result?.hashes).toEqual(['hash-50', 'hash-51']);
    expect(postMock).toHaveBeenCalledTimes(2);
  });
});
