// Audit 6, sign, A6-SGN-03. send() posts whatever the wallet hands back.
//
// The page checks a transaction with the network, shows what it will do and
// asks the wallet to sign it. send() then takes the wallet's answer and posts
// each transaction in it, as it is, and reports their hashes as the result of
// what was shown: nothing compares the answer with what was asked. sdk-dapp
// does not either (signTransactionsWithProvider returns the provider's list).
//
// Whose answer it is depends on the wallet:
// - xPortal over WalletConnect and a Ledger cannot answer with another
//   transaction: their providers put the signature on the transaction asked.
// - The browser extension and the web wallet answer with whole transactions,
//   which their providers rebuild from plain objects. The extension's
//   provider (sdk-extension-provider 5.1.2, startBgrMsgChannel) takes the
//   first window message with target "erdw-contentScript" as the answer and
//   checks neither its origin nor its source. The site's
//   Cross-Origin-Opener-Policy keeps a page that opened it from sending such
//   a message; a frame the page embeds, or the opener on a deployment without
//   that header, can still answer in the wallet's place.
//
// An answer that is not the wallet's cannot carry the reader's signature, so
// it cannot move their funds. It can make the page post someone else's
// transaction and report it as the creation, claim or cancel the reader
// reviewed ("Sent", then its result). And Create books the hashes by
// position, so an answer with fewer transactions, or in another order, books
// the wrong batches as sent and offers the others to sign again.
//
// The control passes today. The others fail today and pass once send() posts
// only transactions that are the ones asked (same sender, receiver, value,
// data and chain, as many and in the same order) and refuses the whole answer
// otherwise, before anything is posted. What a wallet may add stays allowed:
// the signature, the version and options a Ledger signs with, the guardian's
// signature. (sdk-dapp may move a nonce before the wallet is asked; the
// earlier reviews cover that.)

import { Address, Transaction } from '@multiversx/sdk-core';
import { send } from '../send';

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const OTHER = 'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
const KEY = Buffer.from('VESTKEY-8f217c').toString('hex');
const hexOf = (bech32: string) => Address.newFromBech32(bech32).toHex();

const postMock = jest.fn();
const mockWallet: { current: any } = { current: null };

jest.mock('../network', () => ({
  api: async () => ({}),
  forget: () => undefined,
  networkProvider: {}
}));
jest.mock(
  '@multiversx/sdk-dapp/out/store/actions/account/accountActions',
  () => ({ setAccountNonce: () => undefined })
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

/** A claim of one key as the site builds it: the key goes to `contract`. */
const claim = (nonce: bigint, key: number, contract = CONTRACT) =>
  new Transaction({
    sender: Address.newFromBech32(SENDER),
    receiver: Address.newFromBech32(SENDER),
    gasLimit: 12_000_000n,
    chainID: 'D',
    nonce,
    data: new TextEncoder().encode(
      `ESDTNFTTransfer@${KEY}@${key.toString(16).padStart(2, '0')}@01@${hexOf(contract)}@636c61696d`
    )
  });

/** What a wallet adds when it signs: never what the transaction does. */
const signed = (transaction: Transaction) => {
  const copy = Transaction.newFromPlainObject(transaction.toPlainObject());
  copy.signature = Buffer.alloc(64, 7);
  return copy;
};

/** What reached the network: each POST's sender, receiver, nonce and data. */
const posted = () =>
  postMock.mock.calls.map(([, body]: [string, any]) => ({
    sender: body.sender,
    receiver: body.receiver,
    nonce: body.nonce,
    data: Buffer.from(body.data ?? '', 'base64').toString()
  }));

const dataOf = (transaction: Transaction) =>
  Buffer.from(transaction.data).toString();

beforeEach(() => {
  postMock.mockReset();
  postMock.mockImplementation(async (_url: string, body: any) => ({
    data: { txHash: `hash-of-${body.sender.slice(-4)}-${body.nonce}` }
  }));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('A6-SGN-03 what send() does with the answer of the wallet', () => {
  it('control (passes today): the transactions asked, signed, are posted in order', async () => {
    const asked = [claim(42n, 0x0a), claim(43n, 0x0b)];
    mockWallet.current = {
      signTransactions: async (list: Transaction[]) =>
        list.map((transaction) => {
          const copy = signed(transaction);
          // A Ledger signs version 2 with the hash option; a guarded
          // account's wallet adds the guardian's signature.
          copy.version = 2;
          copy.options = 1;
          copy.guardianSignature = Buffer.alloc(64, 9);
          return copy;
        })
    };
    const result = await send(asked, 'Claim');
    expect(posted().map((one) => one.data)).toEqual(asked.map(dataOf));
    expect(result.hashes).toHaveLength(2);
    expect(result.stopped).toBeUndefined();
  });

  it('an answer that sends the key to another contract is refused, not posted', async () => {
    const asked = [claim(42n, 0x0a)];
    mockWallet.current = {
      signTransactions: async () => [signed(claim(42n, 0x0a, OTHER))]
    };
    // Today: posted, and its hash is returned as the claim's.
    await expect(send(asked, 'Claim')).rejects.toBeTruthy();
    expect(posted()).toEqual([]);
  });

  it("an answer that is another account's transaction is refused, not posted", async () => {
    const asked = [claim(42n, 0x0a)];
    const foreign = new Transaction({
      sender: Address.newFromBech32(OTHER),
      receiver: Address.newFromBech32(OTHER),
      gasLimit: 50_000n,
      chainID: 'D',
      nonce: 7n
    });
    mockWallet.current = { signTransactions: async () => [signed(foreign)] };
    // Today: posted, and the page follows its hash as "Claim".
    await expect(send(asked, 'Claim')).rejects.toBeTruthy();
    expect(posted()).toEqual([]);
  });

  it('an answer with fewer transactions than asked is refused, not booked by position', async () => {
    const asked = [claim(42n, 0x0a), claim(43n, 0x0b), claim(44n, 0x0c)];
    mockWallet.current = {
      signTransactions: async (list: Transaction[]) => list.slice(1).map(signed)
    };
    // Today: the second and third are posted (behind a nonce that was never
    // sent), two hashes come back with no "stopped", and a page that books
    // them by position takes them for the first and the second.
    const outcome = await send(asked, 'Claim').then(
      (result) => ({ result }),
      () => ({ result: null })
    );
    expect(outcome.result).toBeNull();
    expect(posted()).toEqual([]);
  });

  it('an answer in another order is refused', async () => {
    const asked = [claim(42n, 0x0a), claim(43n, 0x0b)];
    mockWallet.current = {
      signTransactions: async (list: Transaction[]) =>
        [...list].reverse().map(signed)
    };
    // Today: nonce 43 is posted first and booked as the first transaction.
    const outcome = await send(asked, 'Claim').then(
      (result) => ({ result }),
      () => ({ result: null })
    );
    expect(outcome.result).toBeNull();
    expect(posted()).toEqual([]);
  });
});
