// Sixth audit, fork (A6-FRK-03): the key collections the site vouches for are
// constants of the build, and nothing compares them with the collections the
// contract itself mints from.
//
// config.<network>.ts names `keyCollections`. The Key page (/k/<key>), the box
// on the start page, the token page and the guide's "Check that it is the real
// mvxvest" box use that constant; My vestings, Created by me, the address page
// and the vesting page ask the contract (`getClaimKeyCollection`,
// `getCancelKeyCollection`). Nothing ties the two together: not the banner at
// the top of every page (code hash and owner only), not a test, not CI and not
// deploy.sh.
//
// Whoever runs their own copy deploys their own contract, which issues its own
// two collections, and must change the contract's address (nothing works
// otherwise) and the owner (the banner is red otherwise). The collections are
// two lines further down and nothing asks for them. A site built that way:
//
// 1. vouches for the keys of the deployment it was copied from: it takes
//    VESTKEY-aaaaaa-07, asks ITS OWN contract for claim nonce 7 and opens its
//    own vesting #7, another vesting of another token for another person;
// 2. says of its own contract's keys "Not an mvxvest key";
// 3. prints the other deployment's collections in the box people are told to
//    compare a key with, and says "A key from any other collection is not from
//    mvxvest".
//
// A buyer who checks a key on such a site before paying is shown a vesting
// that key does not open. The same holds on the real site the day a constant
// and the contract drift apart (a typo, a new deployment): every gate passes.
//
// Expected once fixed: the site reads the contract's collections where it
// vouches for a key, or says at the top that the collections it was built for
// are not the contract's. Either passes these tests. The controls pass today.
//
//   cd dapp && npx jest src/pages/tests/audit6_fork_A6-FRK-03.test.tsx

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { CodeCheck } from 'components/shell/CodeCheck';
import { Guide } from '../Guide';
import { KeyPage } from '../Key';

/** The deployment this copy was made from: what the config still names. */
const COPIED_FROM = { claim: 'VESTKEY-aaaaaa', cancel: 'VESTCANCEL-aaaaaa' };
/** The collections this copy's own contract issued and mints from. */
const ON_CHAIN = { claim: 'VESTKEY-bbbbbb', cancel: 'VESTCANCEL-bbbbbb' };

// The state lives inside the factory: it runs when the pages are imported,
// before any constant of this file exists. Addresses are made up.
jest.mock('config', () => {
  const state = {
    keyCollections: { claim: 'VESTKEY-aaaaaa', cancel: 'VESTCANCEL-aaaaaa' }
  };
  return {
    ...jest.requireActual('config'),
    __esModule: true,
    mockState: state,
    contractAddress:
      'erd1qqqqqqqqqqqqqpgq5xev84897cr3s2f6fdwx6l50jqfrg4nc40xs3y3nqe',
    contractCodeHashes: [
      '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246'
    ],
    ownerMultisig:
      'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru',
    get keyCollections() {
      return state.keyCollections;
    }
  };
});
const mockConfig: { keyCollections: { claim: string; cancel: string } } =
  jest.requireMock('config').mockState;

// The chain: the code and the owner are the ones the build names (the banner
// has nothing to say about them), and the contract answers with its own
// collections.
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com',
  api: async () => ({
    codeHash: Buffer.from(
      '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246',
      'hex'
    ).toString('base64'),
    ownerAddress:
      'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru'
  })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({
      claim: 'VESTKEY-bbbbbb',
      cancel: 'VESTCANCEL-bbbbbb'
    }),
    // A claim key's number is its vesting's number; so is the cancel key's
    // here.
    vestingByClaimNonce: async (nonce: number) => nonce,
    vestingByCancelNonce: async (nonce: number) => nonce,
    fee: async () => 10n ** 17n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

const settle = async (rounds = 8) => {
  for (let i = 0; i < rounds; i++) await act(async () => undefined);
};

const Opened = () => <div data-testid='opened'>{useLocation().pathname}</div>;

/** The banner and one page, as the layout shows them. */
const open = async (path: string) => {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <CodeCheck />
      <Routes>
        <Route path='/k/:key' element={<KeyPage />} />
        <Route path='/guide' element={<Guide />} />
        <Route path='/v/:id' element={<Opened />} />
      </Routes>
    </MemoryRouter>
  );
  await settle();
  const text = document.body.textContent ?? '';
  const vesting = screen.queryByTestId('opened')?.textContent ?? null;
  /** A warning at the top that speaks of the collections. */
  const warned = screen
    .queryAllByRole('alert')
    .some((alert) => /collection/i.test(alert.textContent ?? ''));
  view.unmount();
  return {
    text,
    warned,
    /** What became of a key: in one word, for a failure that reads well. */
    key: warned
      ? 'warned'
      : vesting
        ? `opened ${vesting}`
        : /Not an mvxvest key/.test(text)
          ? 'refused'
          : 'other'
  };
};

describe('A6-FRK-03: the config names other collections than the contract mints from', () => {
  beforeEach(() => {
    mockConfig.keyCollections = COPIED_FROM;
  });

  it("does not open this contract's vesting #7 for another deployment's key #7", async () => {
    const seen = await open(`/k/${COPIED_FROM.claim}-07`);
    // Today: 'opened /v/7'.
    expect(seen.key).toMatch(/^(refused|warned)$/);
  });

  it("does not disown the contract's own claim key", async () => {
    const seen = await open(`/k/${ON_CHAIN.claim}-07`);
    // Today: 'refused', with "Not an mvxvest key. mvxvest's claim keys are
    // VESTKEY-aaaaaa".
    expect(seen.key).toMatch(/^(opened \/v\/7|warned)$/);
  });

  it("does not disown the contract's own cancel key", async () => {
    const seen = await open(`/k/${ON_CHAIN.cancel}-07`);
    expect(seen.key).toMatch(/^(opened \/v\/7|warned)$/);
  });

  it('the guide names the collections the contract mints from, or says they differ', async () => {
    const seen = await open('/guide');
    expect(seen.text).toMatch(/Check that it is the real mvxvest/);
    // Today: the box shows VESTKEY-aaaaaa and VESTCANCEL-aaaaaa, and no word
    // anywhere that the contract uses others.
    const named = [ON_CHAIN.claim, ON_CHAIN.cancel].filter((collection) =>
      seen.text.includes(collection)
    );
    expect(seen.warned ? 'warned' : named).toEqual(
      seen.warned ? 'warned' : [ON_CHAIN.claim, ON_CHAIN.cancel]
    );
  });
});

describe('controls (pass today): the config and the contract agree', () => {
  beforeEach(() => {
    mockConfig.keyCollections = ON_CHAIN;
  });

  it("the contract's keys lead to their vestings, with no warning", async () => {
    expect((await open(`/k/${ON_CHAIN.claim}-07`)).key).toBe('opened /v/7');
    expect((await open(`/k/${ON_CHAIN.cancel}-0b`)).key).toBe('opened /v/11');
  });

  it('a look-alike collection is refused, whatever its name', async () => {
    const seen = await open(`/k/${COPIED_FROM.claim}-07`);
    expect(seen.key).toBe('refused');
    expect(seen.text).toContain(ON_CHAIN.claim);
  });

  it('the guide names them', async () => {
    const seen = await open('/guide');
    expect(seen.text).toContain(ON_CHAIN.claim);
    expect(seen.text).toContain(ON_CHAIN.cancel);
    expect(seen.warned).toBe(false);
  });
});
