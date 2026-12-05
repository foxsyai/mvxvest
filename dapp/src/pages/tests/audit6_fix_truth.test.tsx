// Sixth audit, fixes of A6-FRK-01 and A6-FRK-03, each part on its own: the
// audit's tests pass when either the banner warns or the page says the truth,
// so these check both halves apart. The guide's box states what the chain says
// about the owner and the collections; the Key page vouches for keys by the
// contract's collections; the banner warns when the chain and the build
// differ. Addresses are made up.

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { CodeCheck } from 'components/shell/CodeCheck';
import { Guide } from '../Guide';
import { KeyPage } from '../Key';

const MULTISIG =
  'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru';
const SIGNERS = [
  'erd1242424242424242424242424242424242424242424242424242s8duwcq',
  'erd1venxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenq5ezmpv',
  'erd1wamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwams0vwktz'
];
const ONE_KEY =
  'erd1g3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zqucsrjw';
const NEWCOMER =
  'erd13zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyqdjd8z4';
const BUILT_FOR = { claim: 'VESTKEY-aaaaaa', cancel: 'VESTCANCEL-aaaaaa' };
const ON_CHAIN = { claim: 'VESTKEY-bbbbbb', cancel: 'VESTCANCEL-bbbbbb' };

jest.mock('config', () => {
  const state = {
    ownerMultisig:
      'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru',
    keyCollections: { claim: 'VESTKEY-bbbbbb', cancel: 'VESTCANCEL-bbbbbb' }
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
    get ownerMultisig() {
      return state.ownerMultisig;
    },
    get keyCollections() {
      return state.keyCollections;
    },
    ownerQuorum: { signatures: 2, signers: 3 },
    ownerSigners: [
      'erd1242424242424242424242424242424242424242424242424242s8duwcq',
      'erd1venxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenq5ezmpv',
      'erd1wamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwams0vwktz'
    ],
    ownerSignersDistinct: true
  };
});
const mockConfig: {
  ownerMultisig: string;
  keyCollections: { claim: string; cancel: string };
} = jest.requireMock('config').mockState;

/** The chain: the owner's views; a failure when `down`. */
jest.mock('chain/network', () => {
  const { Address } = jest.requireActual('@multiversx/sdk-core');
  const chain = { quorum: 2, board: [] as string[], down: false };
  const number = (value: number) =>
    value === 0 ? new Uint8Array() : Uint8Array.from([value]);
  return {
    mockChain: chain,
    explorerUrl: 'https://devnet-explorer.multiversx.com',
    cached: (_key: string, work: () => Promise<unknown>) => work(),
    isTransient: (error: unknown) =>
      !/function not found/.test(String((error as any)?.message ?? error)),
    api: async () => ({
      codeHash: Buffer.from(
        '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246',
        'hex'
      ).toString('base64'),
      ownerAddress: jest.requireMock('config').mockState.ownerMultisig
    }),
    networkProvider: {
      queryContract: async (query: any) => {
        if (chain.down) throw new Error('/query answered 429');
        const parts =
          query.function === 'getQuorum'
            ? [number(chain.quorum)]
            : query.function === 'getNumBoardMembers'
              ? [number(chain.board.length)]
              : chain.board.map((member) =>
                  Uint8Array.from(Address.newFromBech32(member).getPublicKey())
                );
        return { returnCode: 'ok', returnMessage: '', returnDataParts: parts };
      }
    }
  };
});
const mockChain: { quorum: number; board: string[]; down: boolean } =
  jest.requireMock('chain/network').mockChain;

jest.mock('chain/vesting', () => ({
  vesting: {
    collections: async () => ({
      claim: 'VESTKEY-bbbbbb',
      cancel: 'VESTCANCEL-bbbbbb'
    }),
    vestingByClaimNonce: async (nonce: number) => nonce,
    vestingByCancelNonce: async (nonce: number) => nonce,
    fee: async () => 10n ** 17n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

const settle = async () => {
  for (let i = 0; i < 10; i++) await act(async () => undefined);
};

/** The guide's box alone, without the banner. */
const box = async () => {
  const view = render(
    <MemoryRouter>
      <Guide />
    </MemoryRouter>
  );
  await settle();
  const text =
    screen.getByText('Check that it is the real mvxvest').parentElement!
      .textContent ?? '';
  view.unmount();
  return text;
};

/** The banner alone. */
const banner = async () => {
  const view = render(<CodeCheck />);
  await settle();
  const text =
    screen.queryByRole('alert')?.textContent ??
    screen.queryByRole('status')?.textContent ??
    null;
  view.unmount();
  return text;
};

const Opened = () => {
  const { pathname, search } = useLocation();
  return <div data-testid='opened'>{`${pathname}${search}`}</div>;
};

/** The Key page alone: where a key leads (or what it says). */
const lookUp = async (key: string) => {
  const view = render(
    <MemoryRouter initialEntries={[`/k/${key}`]}>
      <Routes>
        <Route path='/k/:key' element={<KeyPage />} />
        <Route path='/v/:id' element={<Opened />} />
      </Routes>
    </MemoryRouter>
  );
  await settle();
  const opened = screen.queryByTestId('opened')?.textContent;
  const text = document.body.textContent ?? '';
  view.unmount();
  return opened ? `opened ${opened}` : text;
};

beforeEach(() => {
  mockConfig.ownerMultisig = MULTISIG;
  mockConfig.keyCollections = ON_CHAIN;
  Object.assign(mockChain, { quorum: 2, board: SIGNERS, down: false });
});

describe('the guide box says what the chain says', () => {
  it('agrees with the build: a multisig, 2 of 3, 3 different people', async () => {
    const text = await box();
    expect(text).toMatch(/Owner, a multisig/);
    expect(text).toMatch(/2 of 3 signatures/);
    expect(text).toMatch(/3 different people/);
    for (const signer of SIGNERS) expect(text).toContain(signer);
    expect(text).toContain(ON_CHAIN.claim);
  });

  it('an owner that is one wallet', async () => {
    mockConfig.ownerMultisig = ONE_KEY;
    const text = await box();
    expect(text).toMatch(
      /Owner: one wallet, which can upgrade the contract alone/
    );
    expect(text).not.toMatch(/multisig|signatures|different people/);
    for (const signer of SIGNERS) expect(text).not.toContain(signer);
  });

  it('a lowered quorum and a replaced signer', async () => {
    Object.assign(mockChain, {
      quorum: 1,
      board: [SIGNERS[0], SIGNERS[1], NEWCOMER]
    });
    const text = await box();
    expect(text).toMatch(/1 of 3 signatures/);
    expect(text).toContain(NEWCOMER);
    expect(text).not.toContain(SIGNERS[2]);
    // "Different people" is the build's word, for the build's signers only.
    expect(text).not.toMatch(/different people/);
  });

  it('a board that could not be read: nothing taken from the build', async () => {
    mockChain.down = true;
    const text = await box();
    expect(text).toMatch(/could not be read from the chain right now/);
    expect(text).not.toMatch(/signatures|different people|Owner, a multisig/);
    for (const signer of SIGNERS) expect(text).not.toContain(signer);
  });

  it("names the contract's collections when the build names others", async () => {
    mockConfig.keyCollections = BUILT_FOR;
    const text = await box();
    expect(text).toContain(ON_CHAIN.claim);
    expect(text).toContain(ON_CHAIN.cancel);
    expect(text).not.toContain(BUILT_FOR.claim);
  });
});

describe("the Key page vouches by the contract's collections", () => {
  beforeEach(() => {
    mockConfig.keyCollections = BUILT_FOR;
  });

  it("refuses the build's collection when the contract mints elsewhere", async () => {
    const seen = await lookUp(`${BUILT_FOR.claim}-07`);
    expect(seen).toMatch(/Not an mvxvest key/);
    expect(seen).toContain(ON_CHAIN.claim);
    expect(seen).toContain(ON_CHAIN.cancel);
  });

  it("opens the contract's own keys; a cancel key says so", async () => {
    expect(await lookUp(`${ON_CHAIN.claim}-07`)).toBe('opened /v/7');
    expect(await lookUp(`${ON_CHAIN.cancel}-07`)).toBe(
      'opened /v/7?key=cancel'
    );
  });
});

describe('the banner', () => {
  it('is silent when the chain agrees with the build', async () => {
    expect(await banner()).toBeNull();
  });

  it('warns when the owner is one wallet', async () => {
    mockConfig.ownerMultisig = ONE_KEY;
    expect(await banner()).toMatch(/owner is one wallet, not a multisig/);
  });

  it('warns when the quorum or the signers changed', async () => {
    Object.assign(mockChain, {
      quorum: 1,
      board: [SIGNERS[0], SIGNERS[1], NEWCOMER]
    });
    const text = await banner();
    expect(text).toMatch(/asks for 1 of 3 signatures, not the 2 of 3/);
    expect(text).toMatch(/signers are not the ones named/);
  });

  it('warns when the collections differ', async () => {
    mockConfig.keyCollections = BUILT_FOR;
    expect(await banner()).toMatch(/key collections/);
  });
});
