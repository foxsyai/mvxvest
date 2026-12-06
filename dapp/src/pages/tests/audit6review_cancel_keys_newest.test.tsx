// Review of the sixth audit's fixes (PR #20): past the API's window, the cancel
// keys a wallet holds are asked about by name from the newest cancel key down.
//
// A6-KEY-03 taught keysHeld to ask, by name, about every key number the API's
// list left out, newest first, up to 20,000 of them. "Created by me" gave it
// the vesting count as the newest number for the cancel collection too. But a
// cancel key is minted only for a cancelable vesting, so cancel numbers run
// behind vesting ids. With 30,000 vestings of which 12,000 are cancelable, the
// 20,000 names asked were 30,000 down to 10,001: 18,000 numbers never minted.
// The cancel keys past the window stayed unlisted.
//
// The newest cancel number is the highest nonce getVestingByCancelNonce knows:
// it is set at every mint and kept after a burn (views.rs).

import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Created } from '../Created';

const CANCEL = 'VESTCANCEL-bd731d';

type Newest = number | (() => Promise<number>) | undefined;
const state = {
  vestings: 30_000,
  cancelMinted: 12_000,
  asked: [] as Newest[],
  cancelLookups: 0
};

jest.mock('lib', () => ({
  useGetAccount: () => ({
    address: 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl'
  }),
  useGetIsLoggedIn: () => true
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/missing', () => ({
  MISSING_AFTER_MS: 120_000,
  lostSend: async () => undefined
}));
jest.mock('chain/send', () => ({ prepare: jest.fn(), send: jest.fn() }));
// keysHeld reads the newest number only past the API's window; this one
// records what it was given for the cancel collection.
jest.mock('chain/reads', () => ({
  EGLD_INFO: {
    identifier: 'EGLD-000000',
    ticker: 'EGLD',
    name: 'EGLD',
    decimals: 18
  },
  keysCount: async () => 0,
  keysHeld: async (_address: string, collection: string, newest: Newest) => {
    if (collection === CANCEL) state.asked.push(newest);
    return [];
  },
  keyHolder: async () => null,
  historyOf: async () => [],
  refusedPayouts: async () => [],
  tokenInfo: async (identifier: string) => ({
    identifier,
    ticker: identifier.split('-')[0],
    name: identifier,
    decimals: 0,
    verified: true
  }),
  outcomeOf: async () => ({ status: 'pending' }),
  payoutBlock: async () => null
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({ claim: 'VESTKEY-8f217c', cancel: CANCEL }),
    countByCreator: async () => 0,
    idsByCreator: async () => [],
    vestingCount: async () => state.vestings,
    // Every cancel key ever minted names its vesting; a number never minted
    // answers 0.
    vestingByCancelNonce: async (nonce: number) => {
      state.cancelLookups++;
      return nonce >= 1 && nonce <= state.cancelMinted ? nonce * 2 : 0;
    },
    vestings: async () => [],
    vesting: async () => undefined,
    isKeyStamping: async () => true,
    deficit: async () => 0n,
    cancel: async () => ({ data: new Uint8Array(0), gasLimit: 0n })
  }
}));

const newestAsked = async () => {
  render(
    <MemoryRouter initialEntries={['/created']}>
      <Routes>
        <Route path='/created' element={<Created />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 12; i++) await act(async () => undefined);
  expect(state.asked.length).toBeGreaterThan(0);
  const values: number[] = [];
  for (const newest of state.asked)
    values.push(typeof newest === 'function' ? await newest() : (newest ?? -1));
  return values;
};

describe('cancel keys past the window are asked about from the newest cancel key', () => {
  beforeEach(() => {
    state.asked = [];
    state.cancelLookups = 0;
  });

  it('control: when every vesting is cancelable the newest cancel key is the vesting count', async () => {
    state.vestings = 1_100;
    state.cancelMinted = 1_100;
    for (const value of await newestAsked()) expect(value).toBe(1_100);
  });

  it('with 30,000 vestings of which 12,000 are cancelable, the search starts at cancel key 12,000', async () => {
    state.vestings = 30_000;
    state.cancelMinted = 12_000;
    for (const value of await newestAsked()) expect(value).toBe(12_000);
  });

  it('finds the newest cancel key in a few reads, not one per vesting', async () => {
    state.vestings = 1_000_000;
    state.cancelMinted = 654_321;
    for (const value of await newestAsked()) expect(value).toBe(654_321);
    expect(state.cancelLookups).toBeLessThanOrEqual(2 * 21);
  });

  it('no cancel key minted yet: nothing to ask about', async () => {
    state.vestings = 500;
    state.cancelMinted = 0;
    for (const value of await newestAsked()) expect(value).toBe(0);
  });
});
