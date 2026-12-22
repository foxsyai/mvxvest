// Eighth audit, backlog: what a wallet can still change on objects it holds. sdk-dapp
// sets the nonce on the asked transactions inside the signing call, and send() read
// it back after the call: a wallet that then moved it in place compared equal to
// itself, so a transaction could be left waiting at a later nonce and run when the
// gap fills (SNP-02). The answer, too, was checked and then posted from the wallet's
// own objects, one request after the other: one changed in between went out unchecked.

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

describe('the nonce the wallet was asked to sign', () => {
  it('a wallet that moves it in place is refused, and nothing is sent', async () => {
    mockWallet.current = sdkDapp(async (list) =>
      list.map((tx) => {
        tx.nonce += 5n;
        return signed(tx);
      })
    );
    await expect(send([claim()], 'Claim')).rejects.toThrow(/another nonce/);
    expect(postMock).not.toHaveBeenCalled();
    // Back to the one sdk-dapp began with, not to the wallet's.
    expect(mockNonce).toHaveBeenLastCalledWith(50);
  });

  it('so is one that moves it in place and answers with copies', async () => {
    mockWallet.current = sdkDapp(async (list) =>
      list.map((tx) => {
        tx.nonce += 1n;
        return signed(copyOf(tx));
      })
    );
    await expect(send([claim()], 'Claim')).rejects.toThrow(/another nonce/);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('the one sdk-dapp set is sent, also when the wallet answers with the same objects (control)', async () => {
    mockWallet.current = sdkDapp(async (list) => list.map(signed));
    const asked = [claim(), claim()];
    const result = await send(asked, 'Claim');
    expect(result.hashes).toEqual(['hash-50', 'hash-51']);
    expect(String(result.nextNonce)).toBe('52');
    // Plain objects again once it is over.
    expect(Object.getOwnPropertyDescriptor(asked[0], 'nonce')).toMatchObject({
      value: 50n,
      writable: true
    });
  });
});

describe('the nonce the next batch starts from', () => {
  it('is not the one a wallet writes on the asked objects while the first is posted', async () => {
    let held: Transaction[] = [];
    mockWallet.current = sdkDapp(async (list) => {
      held = list;
      return list.map((tx) => signed(copyOf(tx)));
    });
    postMock.mockImplementation(async (_url: string, body: any) => {
      held[1].nonce = 999n;
      return { data: { txHash: `hash-${body.nonce}` } };
    });
    const result = await send([claim(), claim()], 'Claim');
    expect(result.hashes).toEqual(['hash-50', 'hash-51']);
    expect(String(result.nextNonce)).toBe('52');
  });
});

describe('the answer that was checked is the one that is posted', () => {
  it('a wallet that changes the second one while the first is on its way changes nothing', async () => {
    let held: Transaction[] = [];
    mockWallet.current = sdkDapp(async (list) => {
      held = list.map((tx) => signed(copyOf(tx)));
      return held;
    });
    const posted: any[] = [];
    postMock.mockImplementation(async (_url: string, body: any) => {
      posted.push(body);
      held[1].receiver = Address.newFromBech32(OTHER);
      held[1].value = 5n;
      return { data: { txHash: `hash-${body.nonce}` } };
    });
    await send([claim(), claim()], 'Claim');
    expect(posted).toHaveLength(2);
    expect(posted[1].receiver).toBe(SENDER);
    expect(String(posted[1].value)).toBe('0');
  });
});
