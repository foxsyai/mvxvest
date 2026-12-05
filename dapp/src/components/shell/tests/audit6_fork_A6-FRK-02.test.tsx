// Sixth audit, fork (A6-FRK-02): the banner that compares the contract's code
// and owner with what the site was built for can be switched off by a config
// that leaves a list empty, without a word.
//
// CodeCheck.tsx starts with
//   if (!contractAddress || contractCodeHashes.length === 0) return null;
// and compares the owner only when `ownerMultisig !== ''`. So a site built
// with a contract address but no code hash checks NOTHING: not the code, and
// not the owner either, although the config names one. A site built with an
// empty owner never looks at the owner. Both render exactly what a check that
// passed renders: nothing.
//
// The repository ships a config in that state, config.testnet.ts (no hashes,
// no owner): whoever runs their own copy fills in its contract address first,
// and `./deploy.sh testnet` skips the one gate that reads the list. Nothing in
// `pnpm build-mainnet` refuses an empty list either; only deploy.sh does, and
// it is wired to the original site's server.
//
// The guide promises: "Every page compares the contract's code and owner with
// these and warns at the top if they differ."
//
// Expected once fixed: a contract with no code hash listed, or no owner named,
// is said to be unchecked (as an answer without a hash already is, DT-3), and
// the half that can be checked still is. The controls pass today.
//
//   cd dapp && npx jest src/components/shell/tests/audit6_fork_A6-FRK-02.test.tsx

import { act, render, screen } from '@testing-library/react';
import { CodeCheck } from '../CodeCheck';

// Made-up addresses: a contract (0xa1b2... after the contract prefix), a
// multisig (0x33 repeated) and another contract that turns out to own it.
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgq5xev84897cr3s2f6fdwx6l50jqfrg4nc40xs3y3nqe';
const MULTISIG =
  'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru';
const SOMEONE_ELSE =
  'erd1qqqqqqqqqqqqqpgqyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qeqczk8';
const HASH = '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246';
const hashB64 = Buffer.from(HASH, 'hex').toString('base64');

/**
 * What this build was made for; each test sets it before the first render.
 * The state lives inside the factory (it runs when CodeCheck is imported,
 * before any constant of this file exists) and starts as a whole config.
 */
jest.mock('config', () => {
  const state = {
    contractAddress:
      'erd1qqqqqqqqqqqqqpgq5xev84897cr3s2f6fdwx6l50jqfrg4nc40xs3y3nqe',
    contractCodeHashes: [
      '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246'
    ],
    ownerMultisig:
      'erd1qqqqqqqqqqqqqpgqxvenxvenxvenxvenxvenxvenxvenxvenxveskjlvru'
  };
  return {
    __esModule: true,
    mockState: state,
    get contractAddress() {
      return state.contractAddress;
    },
    get contractCodeHashes() {
      return state.contractCodeHashes;
    },
    get ownerMultisig() {
      return state.ownerMultisig;
    }
  };
});
const mockConfig: {
  contractAddress: string;
  contractCodeHashes: string[];
  ownerMultisig: string;
} = jest.requireMock('config').mockState;

/** The chain's answer for the contract's account. */
const mockAccount: { codeHash?: string; ownerAddress?: string } = {};
const mockReads: string[] = [];
jest.mock('chain/network', () => ({
  api: async (path: string) => {
    mockReads.push(path);
    return mockAccount;
  }
}));

const shown = async () => {
  const view = render(<CodeCheck />);
  for (let i = 0; i < 6; i++) await act(async () => undefined);
  const text =
    screen.queryByRole('alert')?.textContent ??
    screen.queryByRole('status')?.textContent ??
    null;
  view.unmount();
  return text;
};

beforeEach(() => {
  mockReads.length = 0;
  mockAccount.codeHash = hashB64;
  mockAccount.ownerAddress = MULTISIG;
});

describe('A6-FRK-02: a config that leaves the list of code hashes empty', () => {
  beforeEach(() => {
    mockConfig.contractAddress = CONTRACT;
    mockConfig.contractCodeHashes = [];
    mockConfig.ownerMultisig = MULTISIG;
  });

  it('says the code is not being checked, never nothing', async () => {
    // Today: null, the same as code that was checked and found right.
    expect(await shown()).toMatch(/not|could not|unchecked|unknown/i);
  });

  it('still checks the owner it names: another owner is red', async () => {
    mockAccount.ownerAddress = SOMEONE_ELSE;
    // Today: null. The account is never read at all.
    expect(await shown()).toMatch(/owner/i);
    expect(mockReads.some((path) => path.includes(CONTRACT))).toBe(true);
  });
});

describe('A6-FRK-02: a config that names no owner', () => {
  beforeEach(() => {
    mockConfig.contractAddress = CONTRACT;
    mockConfig.contractCodeHashes = [HASH];
    mockConfig.ownerMultisig = '';
  });

  it('says the owner is not being checked, never nothing', async () => {
    mockAccount.ownerAddress = SOMEONE_ELSE;
    // Today: null, whoever owns the contract.
    expect(await shown()).toMatch(/owner/i);
  });
});

describe('controls (pass today)', () => {
  it('no contract at all (a network not deployed yet): nothing to check, nothing shown', async () => {
    mockConfig.contractAddress = '';
    mockConfig.contractCodeHashes = [];
    mockConfig.ownerMultisig = '';
    expect(await shown()).toBeNull();
  });

  it('a whole config: silent when the chain agrees, red when the owner differs', async () => {
    mockConfig.contractAddress = CONTRACT;
    mockConfig.contractCodeHashes = [HASH];
    mockConfig.ownerMultisig = MULTISIG;
    expect(await shown()).toBeNull();
    mockAccount.ownerAddress = SOMEONE_ELSE;
    expect(await shown()).toMatch(/owner is no longer the multisig/);
  });
});
