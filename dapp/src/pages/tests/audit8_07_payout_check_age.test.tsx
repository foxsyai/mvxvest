// Eighth audit, nr 7: whether a payout can reach the wallet was read once, when
// the claim or cancel was opened. A panel left open for an hour went on
// offering the signature on that answer, though the issuer had frozen the token
// for the wallet since: the claim runs, the payout is refused and stays at the
// contract until the owners vote. Until the wallet is asked, the answer is read
// again like the page's figures are, and an old one is never signed on.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Mine } from '../Mine';
import { VestingPage } from '../Vesting';

const T = 1_767_225_600;
const ALICE = 'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx';

const vesting = (over: Record<string, unknown>) => ({
  id: 1,
  creator: ALICE,
  beneficiary: ALICE,
  token: 'EVIL-123456',
  total: 1_000n,
  schedule: {
    start: T,
    cliff: T,
    cliffAmount: 0n,
    end: T + 1_000,
    curve: { kind: 'stepped', interval: 100 }
  },
  cancelable: false,
  createdAt: T,
  claimNonce: 1,
  cancelNonce: 0,
  label: '',
  claimed: 0n,
  cancelledAt: 0,
  vested: 500n,
  claimable: 500n,
  finalAmount: 1_000n,
  refunded: 0n,
  timestamp: T + 500,
  ...over
});
const evil = vesting({});
const fine = vesting({ id: 2, claimNonce: 2, token: 'FOX-a1b2c3' });

const state = {
  list: [] as unknown[],
  one: undefined as unknown,
  /** What the network answers for EVIL now. */
  answer: (async () => null) as () => Promise<'frozen' | null>,
  reads: 0,
  /** How many times a panel checked its transactions with the network. */
  prepared: 0,
  refuse: () => undefined as void
};

jest.mock('lib', () => ({
  useGetAccount: () => ({
    address: 'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx'
  }),
  useGetIsLoggedIn: () => true
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
}));
jest.mock('chain/missing', () => ({
  MISSING_AFTER_MS: 120_000,
  lostSend: async () => undefined
}));
jest.mock('chain/send', () => ({
  prepare: async (_sender: string, transactions: unknown[]) => {
    state.prepared++;
    return { transactions, problems: transactions.map(() => null) };
  },
  // The wallet's prompt stays open until the test refuses it.
  send: () =>
    new Promise((_, reject) => {
      state.refuse = () => reject(new Error('refused'));
    })
}));
jest.mock('chain/reads', () => ({
  EGLD_INFO: {
    identifier: 'EGLD-000000',
    ticker: 'EGLD',
    name: 'EGLD',
    decimals: 18
  },
  keysCount: async () => 0,
  keysHeld: async () => [9],
  keyHolder: async () =>
    'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx',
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
  payoutBlock: async (_wallet: string, token: string) => {
    if (token !== 'EVIL-123456') return null;
    state.reads++;
    return state.answer();
  }
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({
      claim: 'VESTKEY-f56bea',
      cancel: 'VESTCANCEL-ae94f5'
    }),
    vesting: async () => state.one,
    isKeyStamping: async () => true,
    deficit: async () => 0n,
    claim: async () => ({ data: new Uint8Array(0), gasLimit: 0n })
  }
}));
jest.mock('chain/mine', () => ({
  claimableVestings: async () => state.list
}));

const flush = async () => {
  for (let i = 0; i < 10; i++) await act(async () => undefined);
};
const click = async (text: string | RegExp) => {
  fireEvent.click(screen.getByText(text));
  await flush();
};

const frozen = async () => 'frozen' as const;
const failed = async () => {
  throw new Error('502');
};

let visibility = 'visible';
const minutes = async (count: number) => {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
  }
};
const lookAway = () => {
  visibility = 'hidden';
};
const comeBack = async () => {
  visibility = 'visible';
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
};

const openClaim = async () => {
  state.one = evil;
  render(
    <MemoryRouter initialEntries={['/v/1']}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  await flush();
  await click('Claim');
  expect(screen.getByText('Sign in your wallet')).toBeTruthy();
};
const sign = () => screen.queryByText('Sign in your wallet');

beforeEach(() => {
  state.list = [];
  state.answer = async () => null;
  state.reads = 0;
  state.prepared = 0;
  visibility = 'visible';
  jest
    .spyOn(document, 'visibilityState', 'get')
    .mockImplementation(() => visibility as DocumentVisibilityState);
  jest.useFakeTimers({ now: (T + 500) * 1000 });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('a claim left open and not signed', () => {
  it('a token frozen meanwhile holds the signature back within a minute', async () => {
    await openClaim();
    state.answer = frozen;
    await minutes(1);
    expect(sign()).toBeNull();
    expect(screen.getByText('Go on anyway')).toBeTruthy();
  });

  it('back after ten minutes, nothing is signed on the old answer while the new one is read', async () => {
    await openClaim();
    lookAway();
    await minutes(10);
    let release: (value: 'frozen') => void = () => undefined;
    state.answer = () => new Promise((resolve) => (release = resolve));
    await comeBack();
    expect(sign()).toBeNull();
    await act(async () => release('frozen'));
    await flush();
    expect(sign()).toBeNull();
    expect(screen.getByText('Go on anyway')).toBeTruthy();
  });

  it('a new read that fails does not lift a freeze that was read', async () => {
    await openClaim();
    state.answer = frozen;
    await minutes(1);
    state.answer = failed;
    await minutes(1);
    expect(sign()).toBeNull();
    lookAway();
    await minutes(5);
    await comeBack();
    await flush();
    expect(sign()).toBeNull();
    expect(screen.getByText('Go on anyway')).toBeTruthy();
  });

  it('a new read that fails after a good answer says it could not be checked', async () => {
    await openClaim();
    expect(document.body.textContent).not.toMatch(/could not be checked/);
    state.answer = failed;
    await minutes(1);
    expect(document.body.textContent).toMatch(
      /could not be checked whether EVIL-123456 can reach this wallet/
    );
  });

  it('the same answer leaves the panel as it is', async () => {
    state.list = [fine, evil];
    render(
      <MemoryRouter>
        <Mine />
      </MemoryRouter>
    );
    await flush();
    await click('Claim all (2)');
    const prepared = state.prepared;
    await minutes(3);
    expect(state.reads).toBeGreaterThan(1);
    expect(state.prepared).toBe(prepared);
    expect(sign()).toBeTruthy();
  });

  it('once the wallet is asked nothing is read again', async () => {
    await openClaim();
    await click('Sign in your wallet');
    const { reads } = state;
    state.answer = frozen;
    await minutes(3);
    expect(state.reads).toBe(reads);
    expect(screen.getByText(/Waiting for your wallet/)).toBeTruthy();
  });

  it('a prompt refused after ten minutes: read again before another signature', async () => {
    await openClaim();
    await click('Sign in your wallet');
    await minutes(10);
    state.answer = frozen;
    await act(async () => state.refuse());
    await flush();
    expect(sign()).toBeNull();
    expect(screen.getByText('Go on anyway')).toBeTruthy();
  });
});

// The review of the eighth audit's repairs: the re-read every minute, and on
// coming back to the page, threw away a read that had not answered yet and
// started another. A read slower than a minute (Claim all over a hundred
// tokens at four requests a second, or a slow API) then never answered, and
// Sign never came.
describe('a read that takes longer than a minute', () => {
  const slow = () =>
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 90_000));

  it('still answers, and Sign comes', async () => {
    state.one = evil;
    state.answer = slow;
    render(
      <MemoryRouter initialEntries={['/v/1']}>
        <Routes>
          <Route path='/v/:id' element={<VestingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await flush();
    await click('Claim');
    expect(sign()).toBeNull();
    await minutes(1);
    expect(state.reads).toBe(1);
    expect(sign()).toBeNull();
    await minutes(1);
    expect(sign()).toBeTruthy();
  });

  it('is not started again when the reader comes back while it runs', async () => {
    state.one = evil;
    state.answer = slow;
    render(
      <MemoryRouter initialEntries={['/v/1']}>
        <Routes>
          <Route path='/v/:id' element={<VestingPage />} />
        </Routes>
      </MemoryRouter>
    );
    await flush();
    await click('Claim');
    lookAway();
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    await comeBack();
    await flush();
    expect(state.reads).toBe(1);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
    expect(sign()).toBeTruthy();
  });
});
