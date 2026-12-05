// Sixth audit, A6-KEY-06, the vesting page's part. The guide's step 9 is
// tested in audit6_keys_A6-KEY-06.test.tsx; the buyers' notices on a
// vesting's page ("Read this page right before paying") say the same about
// an offer: it is paid when the holder accepts it, which can be right after
// they claimed, so reading the page first does not protect it.

import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Vesting } from 'vesting/client';
import { VestingPage } from '../Vesting';

const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu';
const CREATOR =
  'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx';
const SELLER = 'erd1cn8w9h2gfks6fglhxcmfka5w98hym47s0w8r9y4nqq9syh3ddfvsr0ljwe';

jest.mock('config', () => ({
  get contractAddress() {
    return CONTRACT;
  }
}));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
}));
jest.mock('chain/send', () => ({ prepare: jest.fn(), send: jest.fn() }));

const T = 10n ** 18n;
const NOW = 1_792_000_000;
const base: Vesting = {
  id: 7,
  creator: CREATOR,
  beneficiary: SELLER,
  token: 'FOXSY-5d5f3e',
  total: 1_000n * T,
  schedule: {
    start: NOW - 90 * 86_400,
    cliff: NOW - 90 * 86_400,
    cliffAmount: 0n,
    end: NOW + 275 * 86_400,
    curve: { kind: 'linear' }
  },
  cancelable: true,
  createdAt: NOW - 90 * 86_400,
  claimNonce: 7,
  cancelNonce: 7,
  label: 'Seed round',
  claimed: 0n,
  cancelledAt: 0,
  vested: 246n * T,
  claimable: 246n * T,
  finalAmount: 1_000n * T,
  refunded: 0n,
  timestamp: NOW
};
let current: Vesting = base;
let stamping = true;

jest.mock('chain/reads', () => ({
  EGLD_INFO: {
    identifier: 'EGLD-000000',
    ticker: 'EGLD',
    name: 'EGLD',
    decimals: 18
  },
  tokenInfo: async () => ({
    identifier: 'FOXSY-5d5f3e',
    ticker: 'FOXSY',
    name: 'FOXSY',
    decimals: 18,
    verified: true
  }),
  historyOf: async () => [],
  keyHolder: async (collection: string) =>
    collection.startsWith('VESTCANCEL') ? CREATOR : SELLER,
  outcomeOf: async () => ({ status: 'pending' })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    vesting: async () => current,
    collections: async () => ({
      claim: 'VESTKEY-f56bea',
      cancel: 'VESTCANCEL-ae94f5'
    }),
    isKeyStamping: async () => stamping,
    deficit: async () => 0n
  }
}));

const page = async () => {
  const view = render(
    <MemoryRouter initialEntries={['/v/7']}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 8; i++) await act(async () => undefined);
  const notices = [...document.body.querySelectorAll('[role="alert"], div')]
    .map((node) => (node.textContent ?? '').replace(/\s+/g, ' '))
    .filter((text) => /right before paying/i.test(text));
  view.unmount();
  return notices;
};

/** The shortest block that holds the buyers' notice: the notice itself. */
const notice = (texts: string[]) =>
  texts.reduce((a, b) => (b.length < a.length ? b : a), texts[0] ?? '');

const OFFER =
  /never leave an offer on a claim key or on the collection: an offer is paid when the holder accepts it, which can be right after they claimed/i;

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
  current = base;
  stamping = true;
});
afterEach(() => jest.restoreAllMocks());

describe('A6-KEY-06 on the vesting page: an offer is not covered by reading the page', () => {
  it('the Cancelable notice for buyers says never to leave an offer', async () => {
    const text = notice(await page());
    expect(text).toMatch(/Cancelable\. Before you buy its claim key/);
    expect(text).toMatch(OFFER);
  });

  it('so does the notice for a key whose name the stamp no longer follows', async () => {
    current = { ...base, cancelable: false, cancelNonce: 0 };
    stamping = false;
    const text = notice(await page());
    expect(text).toMatch(/The owner has turned the stamp off/);
    expect(text).toMatch(OFFER);
  });
});
