// Sixth audit, fork (A6-FRK-01): the site says who controls the contract from
// constants of the build and never asks the chain.
//
// The guide's box "Check that it is the real mvxvest" prints, from
// config.<network>.ts: "Owner, a multisig", "Owner quorum: 2 of 3 signatures",
// "The owner's signers, 3 different people" and three addresses. The banner on
// every page compares one thing with the chain: the owner's ADDRESS. Whether
// that address is a multisig at all, how many signatures it asks for and who
// sits on its board are never read. The box then says: "Every page compares
// the contract's code and owner with these and warns at the top if they
// differ."
//
// Whoever runs their own copy must change two constants (the contract, or
// nothing works; the owner, or the banner is red). The quorum and the signers
// are the next lines and nothing asks for them: no banner, no test, no CI
// step and no deploy gate reads them. The copy is then green on every page
// while it tells its users that three different people must agree, two of
// three, before the contract that holds their money can be replaced, and
// names three strangers as those people. In truth one key can do it: the
// owner of an upgradeable contract can replace its code, and with it move
// everything locked in it.
//
// The same holds for the real site the day the board changes its own quorum
// or members: the owner's address stays, the banner stays silent and the box
// keeps saying 2 of 3.
//
// Expected once fixed: what the box says about the owner is what the chain
// says (is it a contract, `getQuorum`, `getNumBoardMembers`,
// `getAllBoardMembers` of the owner), or a warning with role alert or status
// says that the owner, its quorum or its signers are not the ones this site
// names. The fake chain below answers every way the app reads today (api,
// fresh, the network provider's queryContract, fetch), so a fix may read as
// it likes. The control passes today.
//
//   cd dapp && npx jest src/pages/tests/audit6_fork_A6-FRK-01.test.tsx

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CodeCheck } from 'components/shell/CodeCheck';
import { Guide } from '../Guide';

// Made-up addresses. A contract's address starts with erd1qqqqqqqqqqqqqpgq.
/** The owner the build names: a multisig, 2 of 3, with these three signers. */
const MULTISIG =
  'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru';
const SIGNERS = [
  'erd1242424242424242424242424242424242424242424242424242s8duwcq',
  'erd1venxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenq5ezmpv',
  'erd1wamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwamhwams0vwktz'
];
/** One person's wallet: the key a copy was deployed with. */
const ONE_KEY =
  'erd1g3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zqucsrjw';
/** Someone who replaced the third signer. */
const NEWCOMER =
  'erd13zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyqdjd8z4';

// The state lives inside the factories: they run when the pages are imported,
// before any constant of this file exists.
jest.mock('config', () => {
  const state = {
    ownerMultisig:
      'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru'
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
    keyCollections: { claim: 'VESTKEY-bbbbbb', cancel: 'VESTCANCEL-bbbbbb' },
    get ownerMultisig() {
      return state.ownerMultisig;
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
const mockConfig: { ownerMultisig: string } =
  jest.requireMock('config').mockState;

/**
 * The chain. The contract's code is the one the build names and its owner is
 * `owner`. An owner that is a contract answers the multisig's views with
 * `quorum` and `board`; an owner that is a wallet has no code and no views.
 */
interface Chain {
  owner: string;
  quorum: number;
  board: string[];
}
jest.mock('chain/network', () => {
  const { Address } = jest.requireActual('@multiversx/sdk-core');
  const CONTRACT =
    'erd1qqqqqqqqqqqqqpgq5xev84897cr3s2f6fdwx6l50jqfrg4nc40xs3y3nqe';
  const HASH = Buffer.from(
    '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246',
    'hex'
  ).toString('base64');
  const chain = { owner: '', quorum: 0, board: [] as string[] };
  const isContract = (address: string) =>
    address.startsWith('erd1qqqqqqqqqqqqqpgq');
  const account = (address: string) => {
    if (address === CONTRACT)
      return {
        address,
        code: '0061736d',
        codeHash: HASH,
        ownerAddress: chain.owner,
        isUpgradeable: true
      };
    if (address === chain.owner && isContract(address))
      return { address, code: '0061736d', codeHash: 'bXVsdGlzaWc=' };
    return { address, balance: '0', nonce: 0 };
  };
  const number = (value: number) =>
    value === 0 ? new Uint8Array() : Uint8Array.from([value]);
  const view = (contract: string, fn: string): Uint8Array[] | null => {
    if (contract !== chain.owner || !isContract(contract)) return null;
    if (fn === 'getQuorum') return [number(chain.quorum)];
    if (fn === 'getNumBoardMembers') return [number(chain.board.length)];
    if (fn === 'getNumProposers') return [number(0)];
    if (fn === 'getAllProposers') return [];
    if (fn === 'getAllBoardMembers')
      return chain.board.map((member) =>
        Uint8Array.from(Address.newFromBech32(member).getPublicKey())
      );
    return null;
  };
  const get = (path: string) => {
    const match = /^\/accounts\/(erd1[a-z0-9]{58})(\?.*)?$/.exec(path);
    if (!match) throw new Error(`${path} answered 404`);
    return account(match[1]);
  };
  const bech32 = (value: any) =>
    typeof value === 'string' ? value : value.toBech32();
  const queryContract = async (query: any) => {
    const parts = view(bech32(query.contract), query.function);
    return parts
      ? {
          function: query.function,
          returnCode: 'ok',
          returnMessage: '',
          returnDataParts: parts
        }
      : {
          function: query.function,
          returnCode: 'function not found',
          returnMessage: 'invalid function (not found)',
          returnDataParts: []
        };
  };
  const answer = (body: unknown, status = 200) => ({
    ok: status === 200,
    status,
    json: async () => body
  });
  const getAnswer = (path: string) => {
    try {
      return answer(get(path));
    } catch {
      return answer({ message: 'not found' }, 404);
    }
  };
  /** The same chain for anything that calls fetch itself. */
  const fetchLike = async (input: any, init?: any) => {
    const url = new URL(String(input?.url ?? input));
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}'));
      const parts = view(body.scAddress, body.funcName);
      const data = parts
        ? {
            returnData: parts.map((part) =>
              Buffer.from(part).toString('base64')
            ),
            returnCode: 'ok',
            returnMessage: ''
          }
        : { returnData: [], returnCode: 'function not found' };
      return answer(
        url.pathname.includes('vm-values')
          ? { data: { data }, code: 'successful', error: '' }
          : data
      );
    }
    const gateway = /^\/address\/(erd1[a-z0-9]{58})$/.exec(url.pathname);
    if (gateway)
      return answer({
        data: { account: account(gateway[1]) },
        code: 'successful',
        error: ''
      });
    return getAnswer(`${url.pathname}${url.search}`);
  };
  return {
    mockChain: chain,
    mockFetch: fetchLike,
    networkName: 'devnet',
    apiUrl: 'https://devnet-api.multiversx.com',
    chainId: 'D',
    explorerUrl: 'https://devnet-explorer.multiversx.com',
    isTransient: (error: unknown) =>
      !/function not found|invalid function/i.test(
        String((error as any)?.message ?? error ?? '')
      ),
    cached: (_key: string, work: () => Promise<unknown>) => work(),
    clearCache: () => undefined,
    forget: () => undefined,
    api: async (path: string) => get(path),
    fresh: async (path: string) => getAnswer(path),
    freshGateway: async (path: string) =>
      fetchLike(`https://devnet-gateway.multiversx.com${path}`),
    networkProvider: { queryContract }
  };
});
const mockChain: Chain = jest.requireMock('chain/network').mockChain;

jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 10n ** 17n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true,
    collections: async () => ({
      claim: 'VESTKEY-bbbbbb',
      cancel: 'VESTCANCEL-bbbbbb'
    })
  }
}));

const realFetch = global.fetch;
beforeAll(() => {
  global.fetch = jest.requireMock('chain/network').mockFetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

/** The banner and the guide, as the layout shows them, and what they say. */
const read = async () => {
  const view = render(
    <MemoryRouter>
      <CodeCheck />
      <Guide />
    </MemoryRouter>
  );
  for (let i = 0; i < 12; i++) await act(async () => undefined);
  const box =
    screen.getByText('Check that it is the real mvxvest').parentElement!
      .textContent ?? '';
  /** A warning that speaks of the owner. */
  const warned = [
    ...screen.queryAllByRole('alert'),
    ...screen.queryAllByRole('status')
  ].some((element) =>
    /owner|quorum|signer|multisig|board/i.test(element.textContent ?? '')
  );
  view.unmount();
  return {
    warned,
    /** What the box states about the owner. */
    says: {
      multisig: /Owner, a multisig/.test(box),
      quorum: /\d+ of \d+ signatures/.exec(box)?.[0] ?? null,
      people: /\d+ different people/.exec(box)?.[0] ?? null,
      signers: [...SIGNERS, ONE_KEY, NEWCOMER].filter(
        // The owner's own address is shown as the owner, not as a signer.
        (address) =>
          address !== mockConfig.ownerMultisig && box.includes(address)
      )
    }
  };
};

describe('A6-FRK-01: what the site says about the owner, against the chain', () => {
  it('the owner is one wallet: not called a multisig of 3 different people', async () => {
    // A copy whose contract is still owned by the key that deployed it. The
    // build names that key as the owner, so the banner has nothing to say.
    mockConfig.ownerMultisig = ONE_KEY;
    Object.assign(mockChain, { owner: ONE_KEY, quorum: 0, board: [] });
    const { warned, says } = await read();
    // Today: { multisig: true, quorum: '2 of 3 signatures',
    //          people: '3 different people', signers: [three strangers] }.
    expect(warned ? 'warned' : says).toEqual(
      warned
        ? 'warned'
        : { multisig: false, quorum: null, people: null, signers: [] }
    );
  });

  it('the owner is a multisig of one signer: not said to need 2 of 3', async () => {
    mockConfig.ownerMultisig = MULTISIG;
    Object.assign(mockChain, { owner: MULTISIG, quorum: 1, board: [ONE_KEY] });
    const { warned, says } = await read();
    // Today: '2 of 3 signatures' and the three signers of the config.
    expect(warned ? 'warned' : says.quorum).toBe(
      warned ? 'warned' : '1 of 1 signatures'
    );
    expect(warned ? 'warned' : says.signers).toEqual(
      warned ? 'warned' : [ONE_KEY]
    );
    expect(warned ? 'warned' : says.people).not.toBe('3 different people');
  });

  it('the board lowered its quorum to 1: not said to need 2', async () => {
    mockConfig.ownerMultisig = MULTISIG;
    Object.assign(mockChain, { owner: MULTISIG, quorum: 1, board: SIGNERS });
    const { warned, says } = await read();
    // Today: '2 of 3 signatures'; the owner's address did not change, so the
    // banner is silent.
    expect(warned ? 'warned' : says.quorum).toBe(
      warned ? 'warned' : '1 of 3 signatures'
    );
  });

  it('a signer was replaced: the one who left is not named as a signer', async () => {
    mockConfig.ownerMultisig = MULTISIG;
    Object.assign(mockChain, {
      owner: MULTISIG,
      quorum: 2,
      board: [SIGNERS[0], SIGNERS[1], NEWCOMER]
    });
    const { warned, says } = await read();
    // Today: the three signers of the config, the one who left included.
    expect(warned ? 'warned' : says.signers).toEqual(
      warned ? 'warned' : [SIGNERS[0], SIGNERS[1], NEWCOMER]
    );
  });
});

describe('control (passes today)', () => {
  it('the chain agrees with the build: the box says so and nothing warns', async () => {
    mockConfig.ownerMultisig = MULTISIG;
    Object.assign(mockChain, { owner: MULTISIG, quorum: 2, board: SIGNERS });
    const { warned, says } = await read();
    expect(warned).toBe(false);
    expect(says).toEqual({
      multisig: true,
      quorum: '2 of 3 signatures',
      people: '3 different people',
      signers: SIGNERS
    });
  });
});
