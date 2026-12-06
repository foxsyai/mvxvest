// Sixth audit, keys, A6-KEY-05: a cancel key looked up by its identifier lands
// on the vesting's page with no word that it is the cancel key.
//
// The guide's step 9 tells a buyer to look a key up "by its number or by the
// key's identifier". The Key page sends both kinds of key to /v/<number> and
// forgets which one was asked about. So someone offered VESTCANCEL-bd731d-07
// pastes it, as told, and reads a vesting of 1,000,000 TFOX with 990,000
// "Claimable now". Nothing says that the key in front of them claims none of
// it: it can only stop the vesting and take what has not vested, 10,000 here
// and less every second.
//
// Whatever the fix says, after a cancel key is looked up the page must say
// that this is the cancel key, or that it cannot claim.

import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { KeyPage } from '../Key';
import { VestingPage } from '../Vesting';

const T = 1_767_225_600;
const DAY = 86_400;

jest.mock('config', () => ({
  get contractAddress() {
    return 'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
  },
  get keyCollections() {
    return { claim: 'VESTKEY-8f217c', cancel: 'VESTCANCEL-bd731d' };
  },
  GITHUB_REPO_URL: 'https://example.org/repository'
}));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/send', () => ({ prepare: jest.fn(), send: jest.fn() }));
jest.mock('chain/missing', () => ({
  MISSING_AFTER_MS: 120_000,
  lostSend: async () => undefined
}));
jest.mock('chain/reads', () => ({
  EGLD_INFO: {
    identifier: 'EGLD-000000',
    ticker: 'EGLD',
    name: 'EGLD',
    decimals: 18
  },
  tokenInfo: async () => ({
    identifier: 'TFOX-d61b09',
    ticker: 'TFOX',
    name: 'TestFox',
    decimals: 0,
    verified: true
  }),
  historyOf: async () => [],
  keysCount: async () => 0,
  // Both keys are with the devnet test wallet of the repository's config.
  keyHolder: async () =>
    'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
  outcomeOf: async () => ({ status: 'pending' }),
  refusedPayouts: async () => []
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    // Vesting 7: 99% vested, nothing claimed, cancelable and still running.
    vesting: async () => ({
      id: 7,
      creator: 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
      beneficiary:
        'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
      token: 'TFOX-d61b09',
      total: 1_000_000n,
      schedule: {
        start: T,
        cliff: T,
        cliffAmount: 0n,
        end: T + 100 * DAY,
        curve: { kind: 'linear' }
      },
      cancelable: true,
      createdAt: T,
      claimNonce: 7,
      cancelNonce: 7,
      label: '',
      claimed: 0n,
      cancelledAt: 0,
      vested: 990_000n,
      claimable: 990_000n,
      finalAmount: 1_000_000n,
      refunded: 0n,
      timestamp: T + 99 * DAY
    }),
    vestingByClaimNonce: async (nonce: number) => (nonce === 7 ? 7 : 0),
    vestingByCancelNonce: async (nonce: number) => (nonce === 7 ? 7 : 0),
    collections: async () => ({
      claim: 'VESTKEY-8f217c',
      cancel: 'VESTCANCEL-bd731d'
    }),
    isKeyStamping: async () => true,
    deficit: async () => 0n
  }
}));

/** What a visitor reads after looking a key up by its identifier. */
const lookedUp = async (identifier: string) => {
  const { container } = render(
    <MemoryRouter initialEntries={[`/k/${identifier}`]}>
      <Routes>
        <Route path='/k/:key' element={<KeyPage />} />
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 14; i++) await act(async () => undefined);
  const text = container.textContent ?? '';
  cleanup();
  return text;
};
/** The words that say which key it is, or how the page begins without them. */
const whichKeySaid = (text: string) =>
  SAYS_WHICH_KEY.exec(text)?.[0] ?? `nothing: ${text.slice(0, 260)}…`;

// "You looked up this vesting's cancel key", "this is the cancel key", "a
// cancel key cannot claim": any of them, or the identifier that was pasted.
const SAYS_WHICH_KEY =
  /looked up[^.]{0,120}cancel key|(this|it) is (the|its|a) cancel key|cancel key[^.]{0,120}(cannot|can not|can't|never|does not|doesn't) claim|VESTCANCEL-bd731d-07/i;

describe('A6-KEY-05: a cancel key looked up by its identifier', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue((T + 99 * DAY) * 1000);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('control: a claim key leads to its vesting and what it can claim', async () => {
    const text = await lookedUp('VESTKEY-8f217c-07');
    expect(text).toMatch(/Keys and people/);
    expect(text).toMatch(/Claimable now\s*990,000/);
  });

  it('a cancel key leads to its vesting and is told apart from the claim key', async () => {
    const text = await lookedUp('VESTCANCEL-bd731d-07');
    // The same page, with the same 990,000 claimable.
    expect(text).toMatch(/Keys and people/);
    expect(text).toMatch(/Claimable now\s*990,000/);
    expect(whichKeySaid(text)).toMatch(SAYS_WHICH_KEY);
  });
});
