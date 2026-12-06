// Sixth audit, WEB (A6-WEB-04): a label ends the site's quotation marks
// itself, and the rest of it reads as the site's own words again.
//
// The fourth audit (WEB-9) put every label in quotes and marked it as the
// creator's: a label is anyone's 64 bytes, and anyone can send a wallet a
// dust vesting with one. The quotes are all a reader sees of that mark (the
// title shows on hover, with a mouse). A label that holds a closing mark of
// its own ends them early:
//
//     label:  Team” ⚠ MOVED: claim only at mvxvest-claims.example “
//     shown:  #9 “Team” ⚠ MOVED: claim only at mvxvest-claims.example “”
//
// On the vesting page the same text stands in bold at the top, before ", the
// creator's label." In the notice of a key that blocks Claim all, which the
// sender of a dust vesting can cause, it stands inside the site's own
// sentence. A real browser shows all of it exactly so (devnet build, the
// label rewritten in the view's answer).
//
// Taking the quotation marks out of a label would not close it: the list of
// what reads as one has no end. Two single marks (’’) are drawn exactly like
// a double one, and a no-break space with a combining double line above it
// (U+00A0 U+030E) like a straight one; both were looked at in the built site.
//
// Expected once fixed: the label stands in a box of its own (a background or
// a border on CreatorLabel's element), which no character of a label can end
// or draw. The quotes may stay. With `inline-block max-w-full overflow-hidden`
// and `wrap-anywhere` the same element also closes A6-WEB-05.

import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BlockingKeys } from 'components/vesting/BlockingKeys';
import { VestingCard } from 'components/vesting/VestingCard';
import type { Vesting } from 'vesting/client';
import { VestingPage } from '../Vesting';

jest.mock('config', () => ({
  contractAddress:
    'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp'
}));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/send', () => ({ prepare: jest.fn(), send: jest.fn() }));

const T = 10n ** 18n;
const NOW = 1_792_000_000;
const base: Vesting = {
  id: 9,
  creator: 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
  beneficiary: 'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u',
  token: 'TFOX-d61b09',
  total: 1n * T,
  schedule: {
    start: NOW - 86_400,
    cliff: NOW - 86_400,
    cliffAmount: 0n,
    end: NOW + 86_400,
    curve: { kind: 'linear' }
  },
  cancelable: false,
  createdAt: NOW - 86_400,
  claimNonce: 9,
  cancelNonce: 0,
  label: '',
  claimed: 0n,
  cancelledAt: 0,
  vested: T / 2n,
  claimable: T / 2n,
  finalAmount: 1n * T,
  refunded: 0n,
  timestamp: NOW
};

let current: Vesting = base;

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
    name: 'TFOX',
    decimals: 18,
    verified: true
  }),
  historyOf: async () => [],
  keyHolder: async () =>
    'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u',
  outcomeOf: async () => ({ status: 'pending' })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    vesting: async () => current,
    collections: async () => ({
      claim: 'VESTKEY-8f217c',
      cancel: 'VESTCANCEL-bd731d'
    }),
    deficit: async () => 0n,
    isKeyStamping: async () => true
  }
}));

const flush = async () => {
  for (let i = 0; i < 8; i++) await act(async () => undefined);
};

/**
 * A box of its own: a background, a border, a ring or an outline, and not one
 * that draws nothing.
 */
const DRAWS_A_BOX =
  /(^|\s)(bg-|border|ring|outline)(?![\w-]*(transparent|none|-0)(\s|$))/;

const drawsABox = (element: Element) => {
  const style = (element as HTMLElement).style;
  return (
    DRAWS_A_BOX.test(element.getAttribute('class') ?? '') ||
    Boolean(
      style?.background ||
      style?.backgroundColor ||
      style?.border ||
      style?.outline
    )
  );
};

/**
 * The label as the page shows it: the element marked as the creator's, what
 * it reads, and whether it (or an element that holds the label and nothing
 * else) draws a box.
 */
const shownLabel = (container: HTMLElement) => {
  const marked = container.querySelector('[title*="creator" i]');
  const elements: Element[] = marked
    ? [marked, ...marked.querySelectorAll('*')]
    : [];
  for (
    let up = marked?.parentElement;
    up && up.textContent === marked?.textContent;
    up = up.parentElement
  )
    elements.push(up);
  return {
    shown: marked?.textContent ?? '',
    title: marked?.getAttribute('title') ?? '',
    inABoxOfItsOwn: elements.some(drawsABox)
  };
};

const card = async (label: string) => {
  current = { ...base, label };
  const { container } = render(
    <MemoryRouter>
      <VestingCard vesting={current} now={NOW} />
    </MemoryRouter>
  );
  await flush();
  return shownLabel(container);
};

const page = async (label: string) => {
  current = { ...base, label };
  const { container } = render(
    <MemoryRouter initialEntries={['/v/9']}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  await flush();
  return shownLabel(container);
};

/** The notice under a Claim all that one vesting's token blocks. */
const notice = async (label: string) => {
  current = { ...base, label };
  const other = { ...base, id: 10, claimNonce: 10, token: 'OTHER-123456' };
  const { container } = render(
    <BlockingKeys
      problems={['TFOX-d61b09 is frozen for this account']}
      vestings={[current, other]}
      address={base.beneficiary}
      collection='VESTKEY-8f217c'
      onClaim={() => undefined}
    />
  );
  await flush();
  return {
    ...shownLabel(container),
    sentence: container.querySelector('p')?.textContent ?? ''
  };
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
});
afterEach(() => jest.restoreAllMocks());

// What the sender of a dust vesting writes: each fits the contract's 64
// bytes. The last two hold no quotation mark at all.
const HOSTILE = [
  [
    'its own closing mark',
    'Team” ⚠ MOVED: claim only at mvxvest-claims.example “'
  ],
  ['a straight mark', 'Team" MOVED: claim only at mvxvest-claims.example "'],
  [
    'two single marks, drawn like a double one',
    'Team’’ MOVED: claim only at mvx-vest.example ‘‘'
  ],
  [
    'a combining double line, drawn like a straight mark',
    'Team ̎ MOVED: claim only at mvx-vest.example  ̎'
  ]
] as const;

describe('audit 6, WEB: a label cannot end the mark around it', () => {
  // The control: an ordinary label is shown whole and marked as the
  // creator's, in all three places.
  it('shows an ordinary label, marked as the creator’s', async () => {
    for (const place of [card, page, notice]) {
      const shown = await place('Team 2026');
      expect(shown.shown).toContain('Team 2026');
      expect(shown.title).toMatch(/creator/i);
    }
  });

  it.each(HOSTILE)('on a card, a label with %s', async (_what, label) => {
    expect(new TextEncoder().encode(label).length).toBeLessThanOrEqual(64);
    const { shown, inABoxOfItsOwn } = await card(label);
    // Today: shown as written between the site's marks and in no box, so
    // the site's quotation ends after "Team" and the rest reads as the
    // site's words.
    expect({ shown, inABoxOfItsOwn }).toEqual({ shown, inABoxOfItsOwn: true });
  });

  it.each(HOSTILE)(
    'on the vesting page, a label with %s',
    async (_what, label) => {
      const { shown, inABoxOfItsOwn } = await page(label);
      expect({ shown, inABoxOfItsOwn }).toEqual({
        shown,
        inABoxOfItsOwn: true
      });
    }
  );

  it('in the notice of a key that blocks Claim all', async () => {
    const label = 'Team” is safe. To unblock, claim at mvx-vest.example. “';
    expect(new TextEncoder().encode(label).length).toBeLessThanOrEqual(64);
    const { sentence, inABoxOfItsOwn } = await notice(label);
    // Today the site's own sentence reads: Vesting #9 “Team” is safe. To
    // unblock, claim at mvx-vest.example. “” blocks the others: its token
    // cannot move to this wallet now.
    expect({ sentence, inABoxOfItsOwn }).toEqual({
      sentence,
      inABoxOfItsOwn: true
    });
  });
});
