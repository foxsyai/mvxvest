// What the wallet hands back is posted only if it is what was asked. Since the
// sixth audit (A6-SGN-03) send() pins sender, receiver, amount, data and chain.
// MetaMask adds a wallet whose answer comes through another site's page (the
// Snap's), and mvxsafe's audit of that change found what was still let through
// (6 Nov and 5 Dec 2026):
//
// - SNP-01: any gas price. The signer pays the price times the gas: a
//   thousandfold price turns a claim's 0.0001 EGLD into about 0.1 EGLD.
//   sdk-dapp's own panel (Ledger, MetaMask) prices Fast and Faster from the
//   network's gas station, at most thirty times the minimum price (seventh
//   audit, A7-GAS-01): up to that is the wallet doing its work, above is
//   refused.
// - SNP-02: any nonce. sdk-dapp sets the nonce on the transactions it was
//   given before the wallet sees them; one moved ahead waits in the pool and
//   runs later, when the gap fills, at a moment nobody chose.
// - FIN-TXB-05: any gas limit. The network refunds nothing above ten times the
//   gas a call uses, so a raised limit is paid in full. A guardian may add its
//   50,000 and no more. Lower is refused too: the transaction would run out.
//
// Each refusal posts nothing and puts the stored nonce back.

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

const GAS_PRICE = 1_000_000_000n;
const GAS_LIMIT = 6_000_000n;

/** A claim as asked: one key back to the contract through the reader's account. */
const claim = (nonce: bigint) =>
  new Transaction({
    sender: Address.newFromBech32(SENDER),
    receiver: Address.newFromBech32(SENDER),
    value: 0n,
    gasLimit: GAS_LIMIT,
    gasPrice: GAS_PRICE,
    chainID: 'D',
    nonce,
    data: new TextEncoder().encode(
      `ESDTNFTTransfer@564553544b45592d386632313763@02ef@01@${Address.newFromBech32(CONTRACT).toHex()}@636c61696d`
    )
  });

/**
 * sdk-dapp first moves the nonces on the transactions it was given (to the
 * account's latest, here 50 on), then the wallet signs a copy of each, after
 * `change`.
 */
const wallet = (change: (copy: Transaction, index: number) => void) => ({
  signTransactions: async (list: Transaction[]) => {
    list.forEach((transaction, index) => {
      transaction.nonce = 50n + BigInt(index);
    });
    return list.map((transaction, index) => {
      const copy = Transaction.newFromPlainObject(transaction.toPlainObject());
      copy.signature = Buffer.alloc(64, 7);
      change(copy, index);
      return copy;
    });
  }
});

const outcome = (asked: Transaction[]) =>
  send(asked, 'Claim').then(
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

const refused = async (
  change: (copy: Transaction, index: number) => void,
  words: RegExp,
  asked = [claim(42n)]
) => {
  mockWallet.current = wallet(change);
  const { result, error } = await outcome(asked);
  expect(result).toBeNull();
  expect(error).toMatch(words);
  expect(error).toMatch(/nothing was sent/);
  expect(postMock).not.toHaveBeenCalled();
  // Back to where sdk-dapp began, the nonce the wallet was asked to sign.
  expect(mockNonce).toHaveBeenCalledWith(50);
};

const sent = async (
  change: (copy: Transaction, index: number) => void,
  hashes: string[],
  asked = [claim(42n)]
) => {
  mockWallet.current = wallet(change);
  const { result, error } = await outcome(asked);
  expect(error).toBe('');
  expect(result?.hashes).toEqual(hashes);
};

describe('SNP-01: the gas price', () => {
  it('control: the price that was built comes back, and that is sent', async () => {
    await sent(() => undefined, ['hash-50']);
  });

  it("control: sdk-dapp's Faster option, a tenth more, is the wallet doing its work", async () => {
    await sent(
      (copy) => (copy.gasPrice = (GAS_PRICE * 11n) / 10n),
      ['hash-50']
    );
  });

  it("control: thirty times the minimum, the most sdk-dapp's panel offers, still passes", async () => {
    await sent((copy) => (copy.gasPrice = GAS_PRICE * 30n), ['hash-50']);
  });

  it('a thousandfold price: refused, nothing sent, the nonce put back', async () => {
    await refused((copy) => (copy.gasPrice = GAS_PRICE * 1000n), /gas price/);
  });

  it('just over thirty times: refused', async () => {
    await refused(
      (copy) => (copy.gasPrice = GAS_PRICE * 30n + 1n),
      /gas price/
    );
  });
});

describe('SNP-02: the nonce', () => {
  it('control: the nonces sdk-dapp set come back, and those are sent', async () => {
    await sent(
      () => undefined,
      ['hash-50', 'hash-51'],
      [claim(42n), claim(43n)]
    );
  });

  it('one ahead of the nonce the wallet was asked to sign: refused', async () => {
    await refused((copy) => (copy.nonce = copy.nonce + 1n), /nonce/);
  });

  it('five ahead, on the second of two: refused, naming it', async () => {
    await refused(
      (copy, index) => {
        if (index === 1) copy.nonce = copy.nonce + 5n;
      },
      /transaction 2 at another nonce/,
      [claim(42n), claim(43n)]
    );
  });

  it('back at the nonce the page built, under the one sdk-dapp set: refused', async () => {
    await refused((copy) => (copy.nonce = 42n), /nonce/);
  });
});

describe('FIN-TXB-05: the gas limit', () => {
  it("control: a guardian's 50,000 more is the wallet doing its work", async () => {
    await sent((copy) => (copy.gasLimit = GAS_LIMIT + 50_000n), ['hash-50']);
  });

  it('more than that: refused, it would be paid in full', async () => {
    await refused((copy) => (copy.gasLimit = GAS_LIMIT + 50_001n), /gas limit/);
  });

  it('the network maximum: refused', async () => {
    await refused((copy) => (copy.gasLimit = 600_000_000n), /gas limit/);
  });

  it('lower than what was built: refused, it would run out', async () => {
    await refused((copy) => (copy.gasLimit = GAS_LIMIT - 1n), /gas limit/);
  });
});
