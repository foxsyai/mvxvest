// Sixth audit, fork (A6-FRK-08): a look-alike collection, pasted into the
// site's own box, gets "No such token on this network".
//
// Anyone can deploy the same code (it is public and its build is
// reproducible) and issue collections with the same name and ticker, as the
// repository's own tools do by default: "MvxVestClaimKey" / VESTKEY and
// "MvxVestCancelKey" / VESTCANCEL. Devnet holds two such deployments today.
// Their keys carry the same names ("Vesting #5 claim key, cancelable") and the
// same attributes ("tags:mvxvest,vesting;..."), and their contract has the
// same code hash. What differs is the six characters after the dash and the
// contract that created them.
//
// A buyer who is shown such a key on a marketplace and pastes its full
// identifier (VESTKEY-bbbbbb-05) is told plainly: "Not an mvxvest key.
// mvxvest's claim keys are ..." (fourth audit, RT1). A buyer who pastes what
// the marketplace shows first, the collection (VESTKEY-bbbbbb), is sent to
// the token page and told "No such token on this network.": true, and no help.
// It reads as "the site does not know this yet", not as "this is not ours".
//
// And the guide's step for buyers says: "before buying one, look its vesting
// up here right before paying, by its number or by the key's identifier". By
// its number is the trap: a look-alike key is named "Vesting #5 claim key"
// too (its contract counts its own vestings from 1), so a buyer who types 5
// reads the REAL vesting #5 on the real site, large and healthy, and pays for
// a key from another collection that opens something else. Only the full
// identifier, collection included, says which vesting a key opens.
//
// Expected once fixed: an identifier with the ticker of one of mvxvest's key
// collections and another suffix is said not to be mvxvest's, and the real
// collection is named; the guide tells a buyer to check by the key's
// identifier and says the number or the name alone proves nothing. The
// controls pass today.
//
//   cd dapp && npx jest src/pages/tests/audit6_fork_A6-FRK-08.test.tsx

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Guide } from '../Guide';
import { lookupTarget } from '../Home';
import { Token } from '../Token';

// Made-up collections: mvxvest's own on this network, and a look-alike's.
const OURS = { claim: 'VESTKEY-aaaaaa', cancel: 'VESTCANCEL-aaaaaa' };
const LOOKALIKE = { claim: 'VESTKEY-bbbbbb', cancel: 'VESTCANCEL-bbbbbb' };

jest.mock('config', () => ({
  ...jest.requireActual('config'),
  __esModule: true,
  keyCollections: { claim: 'VESTKEY-aaaaaa', cancel: 'VESTCANCEL-aaaaaa' }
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
  // What /tokens/<identifier> answers for a collection of NFTs and for an
  // identifier nobody issued: 404.
  tokenInfo: async (identifier: string) => {
    const failure: any = new Error(`/tokens/${identifier} answered 404`);
    failure.status = 404;
    failure.retryable = false;
    throw failure;
  }
}));
jest.mock('chain/mine', () => ({
  tokenVestings: async () => ({ list: [], count: 0 })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({
      claim: 'VESTKEY-aaaaaa',
      cancel: 'VESTCANCEL-aaaaaa'
    }),
    vestingCount: async () => 7,
    tokenTotals: async () => ({ deposited: 0n, claimed: 0n, refunded: 0n }),
    deficit: async () => 0n,
    fee: async () => 10n ** 17n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

const tokenPage = async (identifier: string) => {
  const view = render(
    <MemoryRouter initialEntries={[`/t/${identifier}`]}>
      <Routes>
        <Route path='/t/:token' element={<Token />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 8; i++) await act(async () => undefined);
  const text = document.body.textContent ?? '';
  view.unmount();
  return text;
};

describe('A6-FRK-08: a look-alike key collection, pasted as the marketplace shows it', () => {
  it('control: the box sends a collection identifier to the token page', () => {
    expect(lookupTarget(LOOKALIKE.claim)).toBe(`/t/${LOOKALIKE.claim}`);
    expect(lookupTarget(LOOKALIKE.cancel)).toBe(`/t/${LOOKALIKE.cancel}`);
  });

  it('control: mvxvest’s own collection says what it is', async () => {
    expect(await tokenPage(OURS.claim)).toMatch(
      /This is mvxvest's collection of claim keys, not a token/
    );
  });

  it('control: an identifier nobody issued is no such token, and nothing more', async () => {
    const text = await tokenPage('NOSUCH-123456');
    expect(text).toMatch(/No such token on this network/);
    expect(text).not.toMatch(/mvxvest's/);
  });

  it('a claim key collection with another suffix is said not to be mvxvest’s', async () => {
    const text = await tokenPage(LOOKALIKE.claim);
    // Today: "No such token on this network."
    expect(text).toMatch(/not (from |one of )?mvxvest|look-?alike/i);
    expect(text).toContain(OURS.claim);
  });

  it('a cancel key collection with another suffix is said not to be mvxvest’s', async () => {
    const text = await tokenPage(LOOKALIKE.cancel);
    expect(text).toMatch(/not (from |one of )?mvxvest|look-?alike/i);
    expect(text).toContain(OURS.cancel);
  });
});

describe('A6-FRK-08: what the guide tells a buyer of a claim key', () => {
  const buyersStep = async () => {
    const view = render(
      <MemoryRouter>
        <Guide />
      </MemoryRouter>
    );
    for (let i = 0; i < 6; i++) await act(async () => undefined);
    const text = (
      screen.getByText('Move a claim key').parentElement!.textContent ?? ''
    ).replace(/\s+/g, ' ');
    view.unmount();
    return text;
  };

  it('control: the step sends a buyer to this site and shows a key identifier', async () => {
    const text = await buyersStep();
    expect(text).toMatch(/before buying one, look its vesting up here/);
    expect(text).toContain(`${OURS.claim}-07`);
  });

  it('does not offer the vesting’s number as a check of the key on sale', async () => {
    const text = await buyersStep();
    // Today: "by its number or by the key's identifier".
    expect(text).not.toMatch(/by its number or by the key.s identifier/);
    expect(text).toMatch(
      /number alone|name alone|not by (its|the) number|same (name|number)|(an)?other collection/i
    );
  });
});
