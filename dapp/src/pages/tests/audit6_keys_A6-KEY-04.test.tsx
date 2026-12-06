// Sixth audit, keys, A6-KEY-04: 100 unwanted cancel keys hide a real one.
//
// "Created by me" lists, under "Cancel keys in this wallet", the vestings of
// other creators whose cancel key this wallet holds: a key sent on to a
// treasury, a multisig or a new owner. chain/mine.ts cancelKeysOfOthers keeps
// the 100 highest numbers and the page says nothing about the rest.
//
// Anyone can make cancel keys and send them to anyone: 100 cancelable vestings
// of 1 unit (a handful of transactions, 100 times the creation fee) and a
// transfer. The treasury below holds the cancel key of vesting 7 and then
// receives the cancel keys of vestings 1001 to 1100. Vesting 7 leaves the list
// without a word: the one list that tells this wallet which vestings of
// others it can cancel (the vesting's own page still offers Cancel to whoever
// knows its number).
//
// The list comes from the real chain/mine over the contract's views, so a fix
// may list every key, page them or say how many are held: the page must show
// vesting 7 or say that it holds more keys than it lists.

import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Created } from '../Created';

const T = 1_767_225_600;
const DAY = 86_400;
// Whoever created the vestings: the devnet contract's own address stands in.
const OTHER = 'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
// The key that matters: an employee's vesting, handed to the treasury.
const REAL = 7;

const state = { cancelKeys: [] as number[] };
/** The real key and `dust` newer ones, sent by a stranger. */
const hold = (dust: number) => {
  state.cancelKeys = [REAL];
  for (let i = 1; i <= dust; i++) state.cancelKeys.push(1_000 + i);
};

// A vesting's cancel key carries its number here, for the reader's sake.
const vestingOf = (id: number) => ({
  id,
  creator: OTHER,
  beneficiary: OTHER,
  token: 'TFOX-d61b09',
  total: id === REAL ? 5_000_000n : 1n,
  schedule: {
    start: T,
    cliff: T + 730 * DAY,
    cliffAmount: 0n,
    end: T + 730 * DAY,
    curve: { kind: 'linear' }
  },
  cancelable: true,
  createdAt: T,
  claimNonce: id,
  cancelNonce: id,
  label: '',
  claimed: 0n,
  cancelledAt: 0,
  vested: 0n,
  claimable: 0n,
  finalAmount: id === REAL ? 5_000_000n : 1n,
  refunded: 0n,
  timestamp: T + DAY
});

// The treasury: the devnet test wallet of the repository's devnet config.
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
jest.mock('chain/reads', () => ({
  EGLD_INFO: {
    identifier: 'EGLD-000000',
    ticker: 'EGLD',
    name: 'EGLD',
    decimals: 18
  },
  keysCount: async () => state.cancelKeys.length,
  keysHeld: async () => [...state.cancelKeys].sort((a, b) => a - b),
  keyHolder: async () =>
    'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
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
// The contract's views: this wallet created nothing, each cancel key leads to
// its vesting.
jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({
      claim: 'VESTKEY-8f217c',
      cancel: 'VESTCANCEL-bd731d'
    }),
    countByCreator: async () => 0,
    idsByCreator: async () => [],
    vestingCount: async () => 1_100,
    vestingByCancelNonce: async (nonce: number) => nonce,
    vestings: async (ids: number[]) => ids.map(vestingOf),
    vesting: async (id: number) => vestingOf(id),
    isKeyStamping: async () => true,
    deficit: async () => 0n,
    cancel: async () => ({ data: new Uint8Array(0), gasLimit: 0n })
  }
}));

const showCreated = async () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/created']}>
      <Routes>
        <Route path='/created' element={<Created />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 12; i++) await act(async () => undefined);
  return container;
};
const listsVesting = (container: HTMLElement, id: number) =>
  container.querySelector(`a[href="/v/${id}"]`) !== null;
const vestingsListed = (container: HTMLElement) =>
  container.querySelectorAll('a[href^="/v/"]').length;

describe('A6-KEY-04: cancel keys in this wallet', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue((T + DAY) * 1000);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('control: with 99 unwanted cancel keys the real one is listed', async () => {
    hold(99);
    const container = await showCreated();
    expect(container.textContent).toMatch(/Cancel keys in this wallet/);
    expect(listsVesting(container, REAL)).toBe(true);
    expect(vestingsListed(container)).toBe(100);
  });

  it('with 100 unwanted cancel keys the real one is listed, or the page says it holds more than it lists', async () => {
    hold(100);
    const container = await showCreated();
    expect(container.textContent).toMatch(/Cancel keys in this wallet/);
    // Either is enough: the vesting on the page, or the number of keys held.
    const told =
      listsVesting(container, REAL) ||
      /\b101\b/.test(container.textContent ?? '');
    expect({
      listed: vestingsListed(container),
      'vesting 7 is listed or the page names its 101 keys': told
    }).toEqual({
      listed: expect.any(Number),
      'vesting 7 is listed or the page names its 101 keys': true
    });
  });
});
