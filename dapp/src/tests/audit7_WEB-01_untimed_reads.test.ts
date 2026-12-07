// Seventh audit (MetaMask change), A7-WEB-01: the port left out mvxsafe's time
// limit on sdk-dapp's reads (mvxsafe's audit of 5 Dec 2026, FIN-WEB-06, and the
// second half of FIN-WEB-01's fix: `axios.defaults.timeout = 15000` in
// mvxsafe's src/index.tsx).
//
// sdk-dapp reads through the default axios with no time limit:
// - With native auth on (new here), a sign-in first reads a block hash for the
//   login token (sdk-native-auth-client, native.auth.client.js:
//   `axios.get(url, { headers })`, called by loginWithNativeToken before the
//   wallet is asked). An API that accepts the connection and never answers
//   leaves Connect waiting for ever, with no wallet prompt and no message.
// - A signed-in start waits for GET /transactions/ppu/<shard>
//   (setGasStationMetadata, awaited by initApp), and src/index.tsx draws
//   nothing until initApp and now watchSignIn are done: a blank page for as
//   long as that read hangs.
//
// The app's entry sets no limit. Nothing leaves this test: initApp is a stand-in
// that never answers, which is all the entry needs to show what it set.
// Corrected with the fix: the limit is read when initApp is called, since
// initApp's own reads are among those it must cover.

import { Address, Transaction } from '@multiversx/sdk-core';
import { TransactionManager } from '@multiversx/sdk-dapp/out/managers/TransactionManager/TransactionManager';
import axios from 'axios';

const atInitApp: { timeout?: number } = {};

jest.mock('lib', () => ({
  initApp: () => {
    atInitApp.timeout = Number(
      jest.requireActual('axios').default.defaults.timeout ?? 0
    );
    return new Promise(() => undefined);
  }
}));
jest.mock('../initConfig', () => ({ config: {} }));
jest.mock('../App', () => ({ App: () => null }));
jest.mock('chain/provenSignIn', () => ({ watchSignIn: async () => undefined }));

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';

describe("A7-WEB-01: sdk-dapp's reads have a time limit", () => {
  it('the entry sets one on axios before it starts sdk-dapp', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    // The same module registry as the axios above, so a limit set there shows.
    await import('../index');
    expect(atInitApp.timeout).toBeGreaterThan(0);
    expect(Number(axios.defaults.timeout ?? 0)).toBeGreaterThan(0);
  });

  // The default reaches only requests that set no limit of their own. Posting
  // a signed transaction sets one (TransactionManager: the network's
  // apiTimeout, 4 s), so the default does not shorten or lengthen it: a POST
  // that times out stays what chain/send.ts already treats as maybe arrived
  // (review2_send.test.ts), never "not sent".
  it("control: posting a signed transaction keeps sdk-dapp's own 4 s limit", async () => {
    await import('../index');
    const seen: { url?: string; timeout?: number }[] = [];
    const adapter = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => {
      seen.push({ url: config.url, timeout: config.timeout });
      return {
        data: { txHash: 'hash' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config
      };
    };
    try {
      const transaction = new Transaction({
        sender: Address.newFromBech32(SENDER),
        receiver: Address.newFromBech32(SENDER),
        gasLimit: 50_000n,
        chainID: 'D'
      });
      await TransactionManager.getInstance().send([transaction]);
    } finally {
      axios.defaults.adapter = adapter;
    }
    expect(seen).toEqual([{ url: '/transactions', timeout: 4000 }]);
    expect(axios.defaults.timeout).not.toBe(4000);
  });
});
