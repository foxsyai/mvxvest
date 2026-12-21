// Eighth audit, nr 6 and 8: a vesting page left open reads its figures again
// (A6-RED-05), but not what makes those figures worth paying for: whether the
// contract still holds what it owes, and what the token's issuer has done to
// it since. A buyer coming back to the tab right before paying saw fresh
// figures next to a deficit and a token of the moment the page was opened.
//
// Read through the real cache of chain/network, for two minutes of which an
// answer not named as stale would come back unchanged.

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VestingPage } from '../Vesting';

const T = 1_767_225_600;
const HOLDER = 'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7';

const mockChain = {
  deficit: 0n as bigint | null,
  /** Reads are refused: an outage. */
  down: false,
  deficitReads: 0,
  token: {} as Record<string, unknown>
};

jest.mock('config', () => jest.requireActual('config/config.devnet'));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/send', () => ({ prepare: jest.fn(), send: jest.fn() }));
jest.mock('chain/missing', () => ({
  MISSING_AFTER_MS: 120_000,
  lostSend: async () => undefined
}));
jest.mock('chain/vesting', () => {
  const { cached } = jest.requireActual('chain/network');
  return {
    vesting: {
      vesting: async () => ({
        id: 7,
        creator:
          'erd1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspavcaj',
        beneficiary:
          'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7',
        token: 'FOXSY-5d5f3e',
        total: 1_000n,
        schedule: {
          start: 1_767_225_600,
          cliff: 1_767_225_600,
          cliffAmount: 200n,
          end: 1_767_225_600 + 4 * 86_400,
          curve: { kind: 'stepped', interval: 86_400 }
        },
        cancelable: false,
        createdAt: 1_767_225_600,
        claimNonce: 7,
        cancelNonce: 0,
        label: '',
        claimed: 0n,
        cancelledAt: 0,
        vested: 200n,
        claimable: 200n,
        finalAmount: 1_000n,
        refunded: 0n,
        timestamp: 1_767_225_800
      }),
      collections: async () => ({
        claim: 'VESTKEY-f56bea',
        cancel: 'VESTCANCEL-ae94f5'
      }),
      // As VestingClient names it in the cache.
      deficit: (token: string) =>
        cached(`getDeficit:["${token}"]`, async () => {
          mockChain.deficitReads++;
          if (mockChain.down) throw new Error('refused');
          return mockChain.deficit;
        }),
      fee: async () => 0n,
      tokenFee: async () => 0,
      isKeyStamping: async () => true
    }
  };
});

const answerOf = (url: string) =>
  url.includes('/tokens/')
    ? { ticker: 'FOXSY', name: 'Foxsy', decimals: 0, ...mockChain.token }
    : url.includes('/nfts/')
      ? { owner: HOLDER }
      : [];

const settle = async () => {
  for (let i = 0; i < 40; i++) await act(async () => undefined);
};
const page = () => document.body.textContent ?? '';

/** One minute with the tab in front: the page's own reading again. */
const aMinuteLater = async () => {
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  await settle();
  await act(async () => {
    jest.advanceTimersByTime(1_000);
  });
  await settle();
};

// One clock for the file: the queue of chain/network keeps time across tests.
beforeAll(() => {
  jest.useFakeTimers({ now: (T + 200) * 1000 });
});
afterAll(() => {
  jest.useRealTimers();
});
beforeEach(async () => {
  mockChain.deficit = 0n;
  mockChain.down = false;
  mockChain.deficitReads = 0;
  mockChain.token = {};
  global.fetch = jest.fn(async (url: string) => ({
    ok: !(mockChain.down && String(url).includes('/tokens/')),
    status: mockChain.down && String(url).includes('/tokens/') ? 400 : 200,
    json: async () => answerOf(String(url))
  })) as any;
  // Nothing one test cached is there for the next.
  window.dispatchEvent(new CustomEvent('mvxvest:final'));
  render(
    <MemoryRouter initialEntries={['/v/7']}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  // The queue of chain/network paces the first reads: all are in after this.
  for (let second = 0; second < 5; second++) {
    await settle();
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
  }
  await settle();
  expect(screen.getByText('Keys and people')).toBeTruthy();
  expect(mockChain.deficitReads).toBe(1);
});

describe('nr 6: the contract runs short while the page is open', () => {
  it('is said at the next reading, not only after a reload', async () => {
    expect(page()).not.toMatch(/no longer holds all it owes/);
    mockChain.deficit = 1_000n;
    await aMinuteLater();
    expect(page()).toMatch(/no longer holds all it owes of FOXSY/);
  });
});

describe('nr 8: the issuer acts on the token while the page is open', () => {
  it('a pause is said at the next reading', async () => {
    expect(page()).not.toMatch(/is paused by its issuer/);
    mockChain.token = { isPaused: true };
    await aMinuteLater();
    expect(page()).toMatch(/FOXSY is paused by its issuer/);
  });

  it('so is a transfer role', async () => {
    expect(page()).not.toMatch(/has a transfer role set/);
    mockChain.token = { roles: [{ roles: ['ESDTTransferRole'] }] };
    await aMinuteLater();
    expect(page()).toMatch(/FOXSY has a transfer role set/);
  });
});

// The review of the two repairs above: a new reading that fails must not leave
// the old good answer standing without a word.
describe('a new reading that fails', () => {
  const UNCHECKED = /could not be checked whether the contract still holds/;
  const TOKEN_UNCHECKED = /could not be checked what the issuer of FOXSY/;

  it('says that the deficit and the token could not be checked, until they are', async () => {
    expect(page()).not.toMatch(UNCHECKED);
    expect(page()).not.toMatch(TOKEN_UNCHECKED);
    mockChain.down = true;
    await aMinuteLater();
    expect(mockChain.deficitReads).toBe(2);
    expect(page()).toMatch(UNCHECKED);
    expect(page()).toMatch(TOKEN_UNCHECKED);
    mockChain.down = false;
    await aMinuteLater();
    expect(page()).not.toMatch(UNCHECKED);
    expect(page()).not.toMatch(TOKEN_UNCHECKED);
  });

  it('keeps a shortfall and a pause that were read', async () => {
    mockChain.deficit = 1_000n;
    mockChain.token = { isPaused: true };
    await aMinuteLater();
    mockChain.down = true;
    await aMinuteLater();
    expect(page()).toMatch(/no longer holds all it owes of FOXSY/);
    expect(page()).not.toMatch(UNCHECKED);
    expect(page()).toMatch(/FOXSY is paused by its issuer/);
  });

  it('a contract before version 3 has no such answer, which is not a failure', async () => {
    mockChain.deficit = null;
    await aMinuteLater();
    expect(mockChain.deficitReads).toBe(2);
    expect(page()).not.toMatch(UNCHECKED);
    expect(page()).not.toMatch(/no longer holds/);
  });
});
