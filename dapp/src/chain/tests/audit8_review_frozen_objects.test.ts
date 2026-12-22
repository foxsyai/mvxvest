// Eighth audit, the review of the follow-up: send() watches the nonce sdk-dapp
// sets by redefining the property on the asked objects, and puts a plain one back
// after the signing call. A wallet that froze an object it was handed, or locked
// its nonce, made putting it back throw: send() then failed with a TypeError
// before it put sdk-dapp's stored nonce back, so the next signing began at the
// nonce the wallet's answer had moved it to, and its error hid the real reason.

import { Address, Transaction } from '@multiversx/sdk-core';
import { send } from '../send';

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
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

/** As sdk-dapp's DappProvider: it sets each nonce, then hands the same objects to the wallet. */
const sdkDapp = (wallet: (list: Transaction[]) => Promise<Transaction[]>) => ({
  signTransactions: async (list: Transaction[]) => {
    list.forEach((tx, index) => (tx.nonce = 50n + BigInt(index)));
    return wallet(list);
  }
});
const signed = (tx: Transaction) => {
  tx.signature = Buffer.alloc(64, 7);
  return tx;
};
const copyOf = (tx: Transaction) =>
  Transaction.newFromPlainObject(tx.toPlainObject());

beforeEach(() => {
  postMock.mockReset();
  mockNonce.mockReset();
  postMock.mockImplementation(async (_url: string, body: any) => ({
    data: { txHash: `hash-${body.nonce}` }
  }));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('a wallet that freezes or locks the objects it was handed', () => {
  it('answering with more than was asked, is refused for that and the stored nonce is put back', async () => {
    mockWallet.current = sdkDapp(async (list) => {
      const answer = [signed(copyOf(list[0])), signed(copyOf(list[0]))];
      Object.freeze(list[0]);
      return answer;
    });
    await expect(send([claim()], 'Claim')).rejects.toThrow(
      /2 transactions where 1 was asked/
    );
    expect(postMock).not.toHaveBeenCalled();
    expect(mockNonce).toHaveBeenLastCalledWith(50);
  });

  it('answering honestly after locking the nonce, has its answer sent at the nonce sdk-dapp set', async () => {
    mockWallet.current = sdkDapp(async (list) => {
      const answer = list.map((tx) => signed(copyOf(tx)));
      Object.defineProperty(list[0], 'nonce', {
        value: list[0].nonce,
        writable: false,
        configurable: false
      });
      return answer;
    });
    const result = await send([claim()], 'Claim');
    expect(result.hashes).toEqual(['hash-50']);
    expect(String(result.nextNonce)).toBe('51');
  });

  it('whose own error comes after freezing, is refused with that error', async () => {
    mockWallet.current = sdkDapp(async (list) => {
      Object.freeze(list[0]);
      throw new Error('the user closed the wallet');
    });
    await expect(send([claim()], 'Claim')).rejects.toThrow(
      'the user closed the wallet'
    );
    expect(postMock).not.toHaveBeenCalled();
  });
});
