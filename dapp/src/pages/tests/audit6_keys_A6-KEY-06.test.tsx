// Sixth audit, keys, A6-KEY-06: the guide tells a buyer of a claim key to look
// its vesting up "right before paying". That protects a purchase at a fixed
// price. It does not protect an offer.
//
// An offer on a key (or on the whole collection) is paid when the key's holder
// accepts it, at a moment the holder chooses and the bidder does not see. The
// holder still has the key until then, so they claim everything that has
// vested and accept in the next transaction: the bidder pays the old price for
// a key that has just been emptied. A collection-wide offer buys any key, also
// one whose vesting was cancelled or holds one unit. The contract cannot bind
// an offer to what a key still pays (burning and re-minting the key at each
// claim was rejected, DECISIONS.md 11), so the guide is the only place that
// can say it.
//
// Expected once fixed: step 9 warns about offers (or bids), in its own words.

import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Guide } from '../Guide';

jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({
      claim: 'VESTKEY-8f217c',
      cancel: 'VESTCANCEL-bd731d'
    }),
    vestingCount: async () => 7,
    fee: async () => 100_000_000_000_000_000n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

/** The words of the guide's step on moving and buying a claim key. */
const stepNine = async () => {
  const { container } = render(
    <MemoryRouter>
      <Guide />
    </MemoryRouter>
  );
  for (let i = 0; i < 6; i++) await act(async () => undefined);
  const heading = [...container.querySelectorAll('h3')].find(
    (h3) => h3.textContent === 'Move a claim key'
  );
  return heading?.parentElement?.textContent ?? '';
};

describe('A6-KEY-06: the guide on buying a claim key', () => {
  it('control: it tells a buyer to look the vesting up right before paying', async () => {
    const text = await stepNine();
    expect(text).toMatch(
      /before buying one, look\s+its vesting up here right before paying/
    );
    expect(text).toMatch(/who holds the\s+cancel key/);
  });

  it('it warns that an offer is paid when the holder chooses, after they claimed', async () => {
    expect(await stepNine()).toMatch(/\b(offers?|bids?|bidding|auctions?)\b/i);
  });
});
