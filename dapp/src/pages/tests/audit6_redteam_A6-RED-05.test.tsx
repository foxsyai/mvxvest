// Sixth audit, red team (A6-RED-05): "Claimable now" on a vesting page is the
// figure of the moment the page was opened, for as long as the tab stays open.
//
// The page is where a buyer of a claim key is sent ("Read this page right
// before paying", the guide's step 9). It reads the vesting once. After that
// nothing reads it again unless this browser itself sends a transaction, and
// nothing on the page says when its figures were read. The chain, in a sale
// agreed in a chat or through an offer the seller accepts (no escrow holds the
// key meanwhile):
//
// 1. The buyer opens the page of vesting 7: "Claimed 0, Claimable now 200,000
//    FOXSY", the key held by the seller.
// 2. The seller claims the 200,000. The key comes back to the seller with a
//    new name; the buyer's tab does not change.
// 3. Ten minutes later the buyer looks at the tab again, "right before
//    paying": it still says "Claimable now 200,000 FOXSY". The buyer pays.
//
// Whoever holds the cancel key can do the same with a cancel.
//
// Expected once fixed: while the page is open it reads the vesting again (on a
// clock, or when the tab is looked at again), or it says how old its figures
// are. The test accepts either.
//
// The control passes on ea6ca29; the test marked FAILS fails there.

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VestingPage } from '../Vesting';

const T = 1_767_225_600;

// What the chain holds: the seller's claim changes it.
let mockClaimed = 0n;

jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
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
    identifier: 'FOXSY-5d5f3e',
    ticker: 'FOXSY',
    name: 'Foxsy',
    decimals: 18,
    verified: true
  }),
  historyOf: async () => [],
  keysCount: async () => 0,
  keyHolder: async (collection: string) =>
    collection === 'VESTCANCEL-ae94f5'
      ? 'erd1xvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvesfu7qws'
      : 'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7',
  outcomeOf: async () => ({ status: 'pending' })
}));
jest.mock('chain/mine', () => ({
  tokenVestings: async () => ({ list: [], count: 0 })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    // 1,000,000 FOXSY in steps: 200,000 vested from the start, the next step a
    // day later. What is claimable is what the seller has not claimed yet.
    vesting: async () => ({
      id: 7,
      creator: 'erd1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspavcaj',
      beneficiary:
        'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7',
      token: 'FOXSY-5d5f3e',
      total: 1_000_000n * 10n ** 18n,
      schedule: {
        start: 1_767_225_600,
        cliff: 1_767_225_600,
        cliffAmount: 200_000n * 10n ** 18n,
        end: 1_767_225_600 + 4 * 86_400,
        curve: { kind: 'stepped', interval: 86_400 }
      },
      cancelable: false,
      createdAt: 1_767_225_600,
      claimNonce: 7,
      cancelNonce: 0,
      label: 'Advisors',
      claimed: mockClaimed,
      cancelledAt: 0,
      vested: 200_000n * 10n ** 18n,
      claimable: 200_000n * 10n ** 18n - mockClaimed,
      finalAmount: 1_000_000n * 10n ** 18n,
      refunded: 0n,
      timestamp: Math.floor(Date.now() / 1000)
    }),
    collections: async () => ({
      claim: 'VESTKEY-f56bea',
      cancel: 'VESTCANCEL-ae94f5'
    }),
    vestingCount: async () => 7,
    tokenTotals: async () => ({ deposited: 0n, claimed: 0n, refunded: 0n }),
    fee: async () => 100_000_000_000_000_000n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

const settle = async (rounds = 8) => {
  for (let i = 0; i < rounds; i++) await act(async () => undefined);
};

const open = async () => {
  render(
    <MemoryRouter initialEntries={['/v/7']}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  await settle();
  expect(screen.getByText('Keys and people')).toBeTruthy();
};

const page = () => document.body.textContent ?? '';

/** Ten minutes pass with the tab open, then the reader comes back to it. */
const tenMinutesLater = async () => {
  for (let minute = 0; minute < 10; minute++) {
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await settle(2);
  }
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await settle();
};

describe('audit 6, red team: a vesting page left open while its key is sold', () => {
  beforeEach(() => {
    mockClaimed = 0n;
    jest.useFakeTimers({ now: (T + 200) * 1000 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('control: opened after the claim, the page says nothing is claimable', async () => {
    mockClaimed = 200_000n * 10n ** 18n;
    await open();
    expect(page()).toMatch(/Claimable now\s*0\s*FOXSY/);
    expect(page()).toMatch(/Claimed\s*200,000\s*FOXSY/);
  });

  it('FAILS: opened before the claim, ten minutes later it does not still say 200,000 claimable now', async () => {
    await open();
    expect(page()).toMatch(/Claimable now\s*200,000\s*FOXSY/);
    // The seller claims everything that has vested.
    mockClaimed = 200_000n * 10n ** 18n;
    await tenMinutesLater();
    const text = page();
    const readAgain = /Claimable now\s*0\s*FOXSY/.test(text);
    const saysItsAge =
      /\b(read|loaded|checked|as it was|figures?)\b[^.]{0,80}\b(\d+ (minutes?|min) ago|at \d{1,2}:\d{2})/i.test(
        text
      ) || /\bout of date\b|\bmay have changed\b/i.test(text);
    expect(readAgain || saysItsAge).toBe(true);
  });
});
