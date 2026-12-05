// Created by me lists the cancel keys of others' vestings 100 at a time and
// says how many it holds (sixth audit, A6-KEY-04): one more click brings the
// oldest one, the one a stranger's 100 keys pushed out, into view.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Created } from '../Created';

const T = 1_767_225_600;
const DAY = 86_400;
const OTHER = 'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
const REAL = 7;

const state = { cancelKeys: [] as number[] };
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

const flush = async () => {
  for (let i = 0; i < 12; i++) await act(async () => undefined);
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue((T + DAY) * 1000);
});
afterEach(() => jest.restoreAllMocks());

it('says how many it holds, and lists the rest on request', async () => {
  hold(100);
  const { container } = render(
    <MemoryRouter initialEntries={['/created']}>
      <Routes>
        <Route path='/created' element={<Created />} />
      </Routes>
    </MemoryRouter>
  );
  await flush();
  const listed = () => container.querySelectorAll('a[href^="/v/"]').length;
  expect(listed()).toBe(100);
  expect(container.querySelector(`a[href="/v/${REAL}"]`)).toBeNull();
  expect(container.textContent).toMatch(
    /holds 101 such cancel keys: the newest 100 are listed/
  );
  fireEvent.click(screen.getByText(/^List 1 more$/));
  await flush();
  expect(listed()).toBe(101);
  expect(container.querySelector(`a[href="/v/${REAL}"]`)).not.toBeNull();
  expect(container.textContent).not.toMatch(/such cancel keys/);
});
