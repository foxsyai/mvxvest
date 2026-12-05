// Sixth audit, keys, A6-KEY-02: who holds the cancel key, when it is a smart
// contract, is shown in a form that a second contract can copy.
//
// The guide's step 9 tells a buyer of a claim key to look up "who holds the
// cancel key", and the vesting page answers with a shortened address: its
// first 10 characters and its last 6 (components/ui shortAddress). Every smart
// contract's address starts with erd1qqqqqqqqqqqqqpgq, so for a contract (a
// multisig, a DAO, a locker) the 10 say nothing and the 6 are the checksum:
// 30 bits. A second contract with the same 6 takes about 2^30 tries of one hash.
//
// The pair below is real. MULTISIG is the devnet owner multisig of the
// repository's devnet config. TWIN is the address the network gives a contract
// deployed by erd1qhg8udf28x8zsu8qvxlm4257r2vs85wxl9vr37e59fst2909uxuq0pzhgf at
// its nonce 2242 (sdk-core AddressComputer.computeContractAddress; a devnet
// key made for this search, whose private half was never kept). It was found
// in under four minutes on four cores. Both read "erd1qqqqqq…rtaq6e".
//
// So a team can say "the cancel key sits in the community's multisig", park it
// in a contract of its own, and the page a buyer checks shows the very same
// characters. Whatever the fix shows, two different holders must not read the
// same.

import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VestingPage } from '../Vesting';

const T = 1_767_225_600;
const DAY = 86_400;
const MULTISIG =
  'erd1qqqqqqqqqqqqqpgqyhjacmc59pem8ywgu9e5met6l49mst7lerksrtaq6e';
const TWIN = 'erd1qqqqqqqqqqqqqpgqfu9z2gzv25stdjqdhejn70nczqg0s49cuxuqrtaq6e';
// The two devnet test wallets of the repository's devnet config.
const WALLET = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const OTHER_WALLET =
  'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';

const state = { cancelHolder: '' };

jest.mock('config', () => ({
  get contractAddress() {
    return 'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
  },
  get keyCollections() {
    return { claim: 'VESTKEY-8f217c', cancel: 'VESTCANCEL-bd731d' };
  },
  GITHUB_REPO_URL: 'https://example.org/repository'
}));
jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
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
    identifier: 'TFOX-d61b09',
    ticker: 'TFOX',
    name: 'TestFox',
    decimals: 0,
    verified: true
  }),
  historyOf: async () => [],
  keysCount: async () => 0,
  // The claim key is with the seller, the cancel key with `cancelHolder`.
  keyHolder: async (collection: string) =>
    collection === 'VESTCANCEL-bd731d'
      ? state.cancelHolder
      : 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
  outcomeOf: async () => ({ status: 'pending' }),
  refusedPayouts: async () => []
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    // Cancelable, a quarter vested, still running.
    vesting: async () => ({
      id: 7,
      creator: 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
      beneficiary:
        'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl',
      token: 'TFOX-d61b09',
      total: 1_000_000n,
      schedule: {
        start: T,
        cliff: T,
        cliffAmount: 0n,
        end: T + 400 * DAY,
        curve: { kind: 'linear' }
      },
      cancelable: true,
      createdAt: T,
      claimNonce: 7,
      cancelNonce: 7,
      label: '',
      claimed: 0n,
      cancelledAt: 0,
      vested: 250_000n,
      claimable: 250_000n,
      finalAmount: 1_000_000n,
      refunded: 0n,
      timestamp: T + 100 * DAY
    }),
    collections: async () => ({
      claim: 'VESTKEY-8f217c',
      cancel: 'VESTCANCEL-bd731d'
    }),
    isKeyStamping: async () => true,
    deficit: async () => 0n
  }
}));

/** What the vesting page says about who holds the cancel key. */
const cancelHolderShown = async (holder: string) => {
  state.cancelHolder = holder;
  const { container } = render(
    <MemoryRouter initialEntries={['/v/7']}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  for (let i = 0; i < 10; i++) await act(async () => undefined);
  const fact =
    [...container.querySelectorAll('dt')].find((dt) =>
      dt.textContent?.startsWith('Cancel key')
    )?.nextSibling?.textContent ?? '';
  const notice =
    [...container.querySelectorAll('div')]
      .map((div) => div.textContent ?? '')
      .filter((text) => text.startsWith('Cancelable.'))
      .sort((a, b) => a.length - b.length)[0] ?? '';
  cleanup();
  return { fact, notice: notice.slice(0, 90) };
};

describe('A6-KEY-02: who holds the cancel key', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue((T + 100 * DAY) * 1000);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('control: two wallets read differently', async () => {
    const one = await cancelHolderShown(WALLET);
    const other = await cancelHolderShown(OTHER_WALLET);
    expect(one.fact).toMatch(/^erd1/);
    expect(one.notice).toMatch(/whoever holds the cancel key \(erd1/);
    expect(other).not.toEqual(one);
  });

  it('two smart contracts read differently', async () => {
    const multisig = await cancelHolderShown(MULTISIG);
    const twin = await cancelHolderShown(TWIN);
    expect(multisig.fact).toMatch(/^erd1/);
    // Two addresses: they differ in the characters the page leaves out.
    expect(TWIN).not.toBe(MULTISIG);
    expect(twin).not.toEqual(multisig);
  });
});
