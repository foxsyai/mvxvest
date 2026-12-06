// Seventh audit (MetaMask change), A7-GAS-01: sdk-dapp's own Fast and Faster
// options are refused when the network is busy.
//
// send() refuses a gas price above ten times the one built (GAS_PRICE_CEILING,
// "Ten times stays far above any honest option"). But the price sdk-dapp's
// Confirm panel signs at is not "a tenth more": it is the network's own advice
// (GET /transactions/ppu/<shard>, kept as network.gasStationMetadata), turned
// into a gas price by sdk-dapp-utils' recommendGasPrice, whose only ceiling is
// thirty times the minimum (MAX_GAS_PRICE = MIN_GAS_PRICE * 30). A contract
// call pays 1% of the price on most of its gas, so to be sorted with plain
// transfers at the minimum price (fee per gas unit 1,000,000,000) a claim needs
// about sixteen times the price. That is exactly what the panel offers as Fast
// and Faster when a block's worth of plain transfers waits in the pool.
//
// The panel is the one a Ledger and MetaMask sign through, in mvxvest's own
// page (LedgerProviderStrategy and IframeProviderStrategy both call
// providers/strategies/helpers/signTransactions/signTransactions, which signs
// `Transaction.newFromPlainObject({...plain, gasPrice: gasPriceOption})`).
// A beneficiary who picks Faster on a busy day, the day it is there for, is
// told "the wallet handed back the transaction with a gas price over 10 times
// the one built, so nothing was sent".
//
// The options here come from sdk-dapp's real getGasPriceOptions.

import { Address, Transaction } from '@multiversx/sdk-core';
import { getGasPriceOptions } from '@multiversx/sdk-dapp/out/providers/strategies/helpers/signTransactions/helpers/getCommonData/helpers/getGasPriceOptions';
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
const SHARD = 1;

/** A claim as asked: one key back to the contract through the reader's account. */
const claim = () =>
  new Transaction({
    sender: Address.newFromBech32(SENDER),
    receiver: Address.newFromBech32(SENDER),
    value: 0n,
    gasLimit: GAS_LIMIT,
    gasPrice: GAS_PRICE,
    chainID: 'D',
    nonce: 42n,
    data: new TextEncoder().encode(
      `ESDTNFTTransfer@564553544b45592d386632313763@02ef@01@${Address.newFromBech32(CONTRACT).toHex()}@636c61696d`
    )
  });

/**
 * What the network's gas station says for the signer's shard: the fee per gas
 * unit that gets a transaction into the next blocks. A plain transfer at the
 * minimum price pays exactly 1,000,000,000 per unit.
 */
const BUSY = {
  [SHARD]: { lastBlock: 1, fast: 1_000_000_000, faster: 1_000_000_000 }
};
const QUIET = { [SHARD]: { lastBlock: 1, fast: 0, faster: 0 } };

/** The price sdk-dapp's panel offers under `label` for this transaction. */
const panelOption = (
  asked: Transaction,
  gasStationMetadata: typeof BUSY,
  label: 'Standard' | 'Fast' | 'Faster'
) =>
  BigInt(
    getGasPriceOptions({
      shard: SHARD,
      gasStationMetadata,
      transaction: asked.toPlainObject(),
      initialGasPrice: Number(asked.gasPrice)
    }).find((option) => option.label === label)!.value
  );

/**
 * sdk-dapp sets the nonce, then its panel signs a copy at the option the reader
 * chose (signTransactions.ts, onSign).
 */
const walletAt = (gasPrice: bigint) => ({
  signTransactions: async (list: Transaction[]) => {
    list.forEach((transaction, index) => {
      transaction.nonce = 50n + BigInt(index);
    });
    return list.map((transaction) => {
      const copy = Transaction.newFromPlainObject({
        ...transaction.toPlainObject(),
        gasPrice: Number(gasPrice)
      });
      copy.signature = Buffer.alloc(64, 7);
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

describe("A7-GAS-01: sdk-dapp's own gas price options", () => {
  it('control: on a quiet network Faster is a tenth more, and that is sent', async () => {
    const asked = claim();
    const faster = panelOption(asked, QUIET, 'Faster');
    expect(faster).toBe((GAS_PRICE * 11n) / 10n);
    mockWallet.current = walletAt(faster);
    const { result, error } = await outcome([asked]);
    expect(error).toBe('');
    expect(result?.hashes).toEqual(['hash-50']);
  });

  it("control: sdk-dapp never offers more than thirty times the network's minimum", () => {
    const asked = claim();
    const wild = { [SHARD]: { lastBlock: 1, fast: 1e12, faster: 1e15 } };
    expect(panelOption(asked, wild, 'Faster')).toBe(GAS_PRICE * 30n);
  });

  it('on a busy network the Fast option for a claim is what sdk-dapp offered, so it is sent', async () => {
    const asked = claim();
    const fast = panelOption(asked, BUSY, 'Fast');
    // About sixteen times the price built: honest, and over the ceiling.
    expect(fast).toBeGreaterThan(GAS_PRICE * 10n);
    expect(fast).toBeLessThanOrEqual(GAS_PRICE * 30n);
    mockWallet.current = walletAt(fast);
    const { result, error } = await outcome([asked]);
    expect(error).toBe('');
    expect(result?.hashes).toEqual(['hash-50']);
  });

  it('and so is Faster', async () => {
    const asked = claim();
    mockWallet.current = walletAt(panelOption(asked, BUSY, 'Faster'));
    const { result, error } = await outcome([asked]);
    expect(error).toBe('');
    expect(result?.hashes).toEqual(['hash-50']);
  });

  // Added with the fix: the ceiling is sdk-dapp's own, no higher.
  it('the most sdk-dapp can offer is sent, and one above it is refused', async () => {
    const wild = { [SHARD]: { lastBlock: 1, fast: 1e12, faster: 1e15 } };
    const most = panelOption(claim(), wild, 'Faster');
    mockWallet.current = walletAt(most);
    expect((await outcome([claim()])).error).toBe('');
    mockWallet.current = walletAt(most + 1n);
    const { result, error } = await outcome([claim()]);
    expect(result).toBeNull();
    expect(error).toMatch(/gas price.*nothing was sent/);
  });

  it("control: a price built above that cap still gets the panel's Faster, a tenth more", async () => {
    const asked = claim();
    asked.gasPrice = GAS_PRICE * 40n;
    const faster = panelOption(asked, BUSY, 'Faster');
    expect(faster).toBe(GAS_PRICE * 44n);
    mockWallet.current = walletAt(faster);
    expect((await outcome([asked])).error).toBe('');
  });
});
