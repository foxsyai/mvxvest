// Sixth audit, keys, A6-KEY-01: the fifth audit's RT-2 fix can be got round.
//
// RT-2: "The Token page counted a cancelable vesting as a lock and never said
// so. A team could show a 24 month lock and pull it back." The fix sums what
// cancel key holders can still pull back and marks each cancelable row, but
// only over the vestings the page reads: the newest 2,000 of a token.
//
// So a team buries its lock: one cancelable vesting of 1,000,000,000 LOCK,
// then 2,000 vestings of 1 LOCK that nobody can cancel (41 batches of 49). The
// Token page then reads vestings 2 to 2,001 and shows "Still in the contract:
// 1,000,002,000 LOCK" with not one word about a cancel key, while the team can
// pull the whole billion back at any moment.
//
// The reads below are the contract's own views (count, ids and vestings by
// token), so a fix may read further or say what it did not read: either way
// the page must not show that lock without a word on cancel keys.

import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Token } from '../Token';

const T = 1_767_225_600;
const DAY = 86_400;
// The devnet test wallet of the repository's devnet config.
const TEAM = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const BILLION = 1_000_000_000n;

const state = { dust: 2_000 };

/** Vesting 1 is the team's lock; 2 and up are 1 LOCK each, not cancelable. */
const vestingOf = (id: number) => {
  const lock = id === 1;
  const total = lock ? BILLION : 1n;
  return {
    id,
    creator: TEAM,
    beneficiary: TEAM,
    token: 'LOCK-123abc',
    total,
    schedule: {
      start: T,
      cliff: T + 730 * DAY,
      cliffAmount: 0n,
      end: T + 730 * DAY,
      curve: { kind: 'linear' }
    },
    createdAt: T,
    label: lock ? 'Team, locked 24 months' : '',
    claimNonce: id,
    cancelNonce: lock ? 1 : 0,
    cancelable: lock,
    claimed: 0n,
    cancelledAt: 0,
    finalAmount: total,
    refunded: 0n,
    vested: 0n,
    claimable: 0n,
    timestamp: T + DAY
  };
};

jest.mock('config', () => ({
  get contractAddress() {
    return 'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
  },
  get keyCollections() {
    return { claim: 'VESTKEY-8f217c', cancel: 'VESTCANCEL-bd731d' };
  }
}));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/reads', () => ({
  EGLD_INFO: {
    identifier: 'EGLD-000000',
    ticker: 'EGLD',
    name: 'EGLD',
    decimals: 18
  },
  tokenInfo: async () => ({
    identifier: 'LOCK-123abc',
    ticker: 'LOCK',
    name: 'Lock',
    decimals: 0,
    verified: true
  }),
  keysHeld: async () => []
}));
// The contract's views, as the contract answers them: the index by token is
// oldest first and a page holds at most 100 ids.
jest.mock('chain/vesting', () => ({
  vesting: {
    countByToken: async () => 1 + state.dust,
    idsByToken: async (_token: string, from: number, size: number) => {
      const count = 1 + state.dust;
      const ids: number[] = [];
      for (let id = from + 1; id <= Math.min(from + size, count); id++)
        ids.push(id);
      return ids;
    },
    vestings: async (ids: number[]) => ids.map(vestingOf),
    tokenTotals: async () => ({
      deposited: BILLION + BigInt(state.dust),
      claimed: 0n,
      refunded: 0n
    }),
    deficit: async () => 0n,
    isKeyStamping: async () => true
  }
}));

const showToken = async () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/t/LOCK-123abc']}>
      <Routes>
        <Route path='/t/:token' element={<Token />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 12; i++) await act(async () => undefined);
  return container;
};
const factOf = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll('dt')].find((dt) => dt.textContent === label)
    ?.nextSibling?.textContent ?? '';
/** What the page says outside the table's rows. */
const wordsOf = (container: HTMLElement) => {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('tbody').forEach((rows) => rows.remove());
  return copy.textContent ?? '';
};
// Not the heading "Claimed / refunded on cancel", which is always there.
const SAYS_IT_CAN_BE_UNDONE = /cancel key|cancelable|pulled back/i;

describe('A6-KEY-01: a cancelable lock on the Token page', () => {
  it('control: with every vesting read, the page says the billion can be pulled back', async () => {
    state.dust = 1_999;
    const container = await showToken();
    expect(factOf(container, 'Still in the contract')).toMatch(
      /1,000,001,999\s*LOCK/
    );
    expect(factOf(container, 'Still in the contract')).toMatch(
      /1,000,000,000\s*LOCK can still be pulled back by cancel key holders/
    );
  });

  it('with 2,000 newer vestings of 1 LOCK, the page still says the lock can be undone', async () => {
    state.dust = 2_000;
    const container = await showToken();
    // The contract's total includes the team's billion.
    expect(factOf(container, 'Still in the contract')).toMatch(
      /1,000,002,000\s*LOCK/
    );
    expect(wordsOf(container)).toMatch(SAYS_IT_CAN_BE_UNDONE);
  });
});
