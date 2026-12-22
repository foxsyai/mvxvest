// Eighth audit, backlog: the Token page was not read again while it stayed open.
// Someone who judges a project's lock by it saw the figures, the deficit and the
// issuer's powers of the moment it was opened. It now reads them again as the
// vesting page does. A token of thousands of vestings takes dozens of reads, so
// there only what the contract and the issuer say of the token is read again.

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Token } from '../Token';

const T = 1_767_225_600;
const mockChain = {
  claimed: 0n,
  deficit: 0n,
  token: {} as Record<string, unknown>,
  down: false,
  totalsDown: false,
  count: 1,
  listed: 2_000,
  listReads: 0,
  olderReads: 0
};
const mockVesting = {
  id: 9,
  creator: 'erd1cn8w9h2gfks6fglhxcmfka5w98hym47s0w8r9y4nqq9syh3ddfvsr0ljwe',
  beneficiary: 'erd16pe79ay2m6g7ap9vpshvvqaqc3ayplwuqw0rkwj2gqvv0egn0wjsyzvjwd',
  token: 'FOXSY-5d5f3e',
  total: 1_000n,
  schedule: {
    start: T,
    cliff: T,
    cliffAmount: 0n,
    end: T + 730 * 86_400,
    curve: { kind: 'linear' }
  },
  cancelable: false,
  createdAt: T,
  claimNonce: 9,
  cancelNonce: 0,
  label: '',
  claimed: 0n,
  cancelledAt: 0,
  vested: 400n,
  claimable: 400n,
  finalAmount: 1_000n,
  refunded: 0n,
  timestamp: T
};

jest.mock('config', () => jest.requireActual('config/config.devnet'));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
// Through the real cache of chain/network: an answer not named as stale would
// come back unchanged for two minutes.
jest.mock('chain/vesting', () => {
  const { cached } = jest.requireActual('chain/network');
  return {
    vesting: {
      collections: async () => ({
        claim: 'VESTKEY-f56bea',
        cancel: 'VESTCANCEL-ae94f5'
      }),
      tokenTotals: (token: string) =>
        cached(`getTokenTotals:["${token}"]`, async () => {
          if (mockChain.totalsDown) throw new Error('refused');
          return {
            deposited: 1_000n,
            claimed: mockChain.claimed,
            refunded: 0n
          };
        }),
      deficit: (token: string) =>
        cached(`getDeficit:["${token}"]`, async () => {
          if (mockChain.down) throw new Error('refused');
          return mockChain.deficit;
        })
    }
  };
});
jest.mock('chain/mine', () => ({
  tokenVestings: async () => {
    mockChain.listReads++;
    return {
      list: Array.from(
        { length: Math.min(mockChain.count, mockChain.listed) },
        () => ({
          ...mockVesting
        })
      ),
      count: mockChain.count
    };
  },
  olderPullable: async () => {
    mockChain.olderReads++;
    return { pullable: 0n, unread: 0 };
  }
}));

const settle = async () => {
  for (let i = 0; i < 40; i++) await act(async () => undefined);
};
const seconds = async (count: number) => {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    await settle();
  }
};
const aMinuteLater = async () => {
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  await settle();
  await seconds(2);
};
const page = () => document.body.textContent ?? '';
const open = async () => {
  render(
    <MemoryRouter initialEntries={['/t/FOXSY-5d5f3e']}>
      <Routes>
        <Route path='/t/:token' element={<Token />} />
      </Routes>
    </MemoryRouter>
  );
  await settle();
  await seconds(4);
  expect(screen.getByText('Deposited in total')).toBeTruthy();
};

beforeAll(() => {
  jest.useFakeTimers({ now: T * 1000 });
});
afterAll(() => {
  jest.useRealTimers();
});
beforeEach(() => {
  Object.assign(mockChain, {
    claimed: 0n,
    deficit: 0n,
    token: {},
    down: false,
    totalsDown: false,
    count: 1,
    listed: 2_000,
    listReads: 0,
    olderReads: 0
  });
  global.fetch = jest.fn(async () => ({
    ok: !mockChain.down,
    status: mockChain.down ? 400 : 200,
    json: async () => ({
      ticker: 'FOXSY',
      name: 'Foxsy',
      decimals: 0,
      ...mockChain.token
    })
  })) as any;
  window.dispatchEvent(new CustomEvent('mvxvest:final'));
});

describe('a Token page left open', () => {
  it('shows what was claimed since', async () => {
    await open();
    expect(page()).not.toMatch(/321/);
    mockChain.claimed = 321n;
    await aMinuteLater();
    expect(page()).toMatch(/321/);
  });

  it('says that the contract runs short since, and that the issuer paused the token', async () => {
    await open();
    mockChain.deficit = 1_000n;
    mockChain.token = { isPaused: true };
    await aMinuteLater();
    expect(page()).toMatch(/no longer holds all it owes of FOXSY/);
    expect(page()).toMatch(/FOXSY is paused by its issuer/);
  });

  it('says when the new reading failed', async () => {
    await open();
    expect(page()).not.toMatch(/could not be checked/);
    mockChain.down = true;
    await aMinuteLater();
    expect(page()).toMatch(
      /could not be checked whether the contract still holds/
    );
    expect(page()).toMatch(/could not be checked what the issuer of FOXSY/);
  });
});

// The review of this repair: the figures themselves could go stale unsaid.
describe('its own figures', () => {
  it('are said to be old when only their new reading failed, until one answers', async () => {
    await open();
    expect(page()).not.toMatch(/could not be read again/);
    mockChain.totalsDown = true;
    await aMinuteLater();
    expect(page()).toMatch(/could not be read again/);
    expect(screen.getByText('Deposited in total')).toBeTruthy();
    mockChain.totalsDown = false;
    await aMinuteLater();
    expect(page()).not.toMatch(/could not be read again/);
  });
});

describe('a token of thousands of vestings', () => {
  it('with few enough listed, the older ones are not read again each minute', async () => {
    mockChain.count = 700;
    mockChain.listed = 300;
    await open();
    const { listReads, olderReads } = mockChain;
    expect(olderReads).toBe(1);
    await aMinuteLater();
    expect(mockChain.listReads).toBe(listReads + 1);
    expect(mockChain.olderReads).toBe(olderReads);
  });

  it('is not listed anew each minute, while its deficit is read again', async () => {
    mockChain.count = 2_500;
    await open();
    const { listReads, olderReads } = mockChain;
    mockChain.deficit = 1_000n;
    await aMinuteLater();
    expect(page()).toMatch(/no longer holds all it owes of FOXSY/);
    expect(mockChain.listReads).toBe(listReads);
    expect(mockChain.olderReads).toBe(olderReads);
  });
});

// The review of the follow-up: past REREAD_AT_MOST listed vestings the list and
// the totals beside it stay as first read while the deficit and the issuer's
// powers are read again, and the page did not say so.
describe('a page whose list is not read again', () => {
  it('says so', async () => {
    mockChain.count = 2_500;
    await open();
    expect(page()).toMatch(/not read again while the page stays open/);
  });

  it('a page whose list is read again does not (control)', async () => {
    await open();
    expect(page()).not.toMatch(/not read again while the page stays open/);
  });
});
