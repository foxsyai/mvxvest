// Eighth audit, backlog: the answer whether a payout can reach the wallet was
// held back as too old when the minute's timer or the reader's return fired,
// not by its age when Sign is pressed. A laptop that wakes with the tab still
// in front runs neither before a quick press: the wallet was asked on an answer
// of before it slept, though the issuer had frozen the token since.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Created } from '../Created';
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
  /** How many times the wallet was asked. */
  sent: 0,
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
    return { transactions, problems: transactions.map(() => null) };
  },
  // The wallet's prompt stays open until the test refuses it.
  send: () => {
    state.sent++;
    return new Promise((_, reject) => {
      state.refuse = () => reject(new Error('refused'));
    });
  }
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
    claim: async () => ({ data: new Uint8Array(0), gasLimit: 0n }),
    cancel: async () => ({ data: new Uint8Array(0), gasLimit: 0n }),
    vestingCount: async () => 9
  }
}));
jest.mock('chain/mine', () => ({
  claimableVestings: async () => state.list,
  createdVestings: async () => ({ list: state.list, count: state.list.length }),
  cancelKeysOfOthers: async () => []
}));

const flush = async () => {
  for (let i = 0; i < 10; i++) await act(async () => undefined);
};
const click = async (text: string | RegExp) => {
  fireEvent.click(screen.getByText(text));
  await flush();
};

const frozen = async () => 'frozen' as const;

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
  state.sent = 0;
  jest.useFakeTimers({ now: (T + 500) * 1000 });
});
afterEach(() => {
  jest.useRealTimers();
});

/** The clock moves on and no timer runs: a laptop that slept. */
const asleep = (milliseconds: number) =>
  jest.setSystemTime(Date.now() + milliseconds);

describe('Sign pressed on an old answer', () => {
  it('does not ask the wallet: the token is read again first', async () => {
    await openClaim();
    asleep(600_000);
    state.answer = frozen;
    await click('Sign in your wallet');
    expect(state.sent).toBe(0);
    expect(state.reads).toBe(2);
    expect(sign()).toBeNull();
    expect(screen.getByText('Go on anyway')).toBeTruthy();
  });

  it('is offered again when the token can still reach the wallet', async () => {
    await openClaim();
    asleep(600_000);
    await click('Sign in your wallet');
    expect(state.sent).toBe(0);
    await click('Sign in your wallet');
    expect(state.sent).toBe(1);
  });

  it('holds back Claim all too', async () => {
    state.list = [fine, evil];
    render(
      <MemoryRouter>
        <Mine />
      </MemoryRouter>
    );
    await flush();
    await click('Claim all (2)');
    asleep(600_000);
    state.answer = frozen;
    await click('Sign in your wallet');
    expect(state.sent).toBe(0);
    expect(state.reads).toBe(2);
  });
});

describe('Sign pressed on an old answer in Created', () => {
  it('does not ask the wallet to cancel: the token is read again first', async () => {
    state.list = [
      vesting({ id: 9, cancelable: true, cancelNonce: 9, claimNonce: 9 })
    ];
    render(
      <MemoryRouter>
        <Created />
      </MemoryRouter>
    );
    await flush();
    await click('Cancel');
    expect(sign()).toBeTruthy();
    asleep(600_000);
    state.answer = frozen;
    await click('Sign in your wallet');
    expect(state.sent).toBe(0);
    expect(state.reads).toBe(2);
    expect(sign()).toBeNull();
  });
});

describe('Sign pressed on a recent answer', () => {
  it('asks the wallet at once (control)', async () => {
    await openClaim();
    asleep(30_000);
    await click('Sign in your wallet');
    expect(state.sent).toBe(1);
    expect(state.reads).toBe(1);
  });
});

// The review of the follow-up: the minute's re-read answers a few seconds after
// it starts, so the answer is a little over a minute old while it is on its
// way. Held back there, a press brought the checks back and asked for a second
// one; only an answer older than a read can take is old.
describe('Sign pressed while the minute’s re-read is on its way', () => {
  it('asks the wallet at once', async () => {
    await openClaim();
    // The read the minute starts takes its time.
    state.answer = () => new Promise(() => undefined);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
    expect(state.reads).toBe(2);
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await click('Sign in your wallet');
    expect(state.sent).toBe(1);
  });
});
