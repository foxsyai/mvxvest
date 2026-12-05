// Sixth audit, red team (A6-RED-04): the vesting page names a key by a number
// that reads as ANOTHER key's identifier.
//
// A key's identifier ends in its number in hexadecimal: the claim key of
// vesting 16 is VESTKEY-f56bea-10, the one of vesting 10 is VESTKEY-f56bea-0a.
// That identifier is what a wallet, an explorer and a marketplace show, and
// what the start page's box takes (fourth audit, RT1). The vesting page prints
// the same key in a third spelling, the collection and the number in decimal:
//
//   vesting 10:  "Claim key (VESTKEY-f56bea #10)"
//
// From key 10 on, that line is the identifier of someone else's key (mainnet
// had 3 vestings on 5 Dec 2026: the trap opens with the tenth). The chain:
//
// 1. Vesting 16 is worth nothing any more (claimed in full, or cancelled the
//    day after it was made). Its key is VESTKEY-f56bea-10.
// 2. Vesting 10 belongs to a stranger and holds a fortune still to vest.
// 3. The seller offers "claim key VESTKEY-f56bea-10" and links the real site,
//    /v/10. A buyer who types the identifier's last part into the box lands
//    there too, with nobody's help.
// 4. The page of vesting 10 answers "Claim key (VESTKEY-f56bea #10)", held by
//    a wallet, a fortune claimable: the real site confirms the key on offer.
//    The buyer pays for the key of vesting 16.
//
// The cancel key has the same trap, and its number is not even the vesting's:
// "Cancel key (VESTCANCEL-ae94f5 #26)" is the key VESTCANCEL-ae94f5-1a.
//
// The same line is all the page gives against a look-alike collection (a copy
// of the contract mints "Vesting #10 claim key" too, as VESTKEY-<six other
// characters>-0a): a buyer can only tell the two apart by an identifier the
// page never prints.
//
// Expected once fixed: wherever the page names a key it writes the identifier
// the chain gives it (keyId: VESTKEY-f56bea-0a), the one thing a buyer can
// compare letter by letter with the NFT on offer, and never the collection
// followed by a decimal number.
//
// The two tests marked FAILS fail on ea6ca29; the controls pass today and after.

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { keyId, parseKeyId } from 'vesting/identifiers';
import { lookupTarget } from '../Home';
import { VestingPage } from '../Vesting';

const T = 1_767_225_600;
const HOLDER = 'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7';
const COLD = 'erd1xvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvesfu7qws';
const CLAIM_KEYS = 'VESTKEY-f56bea';
const CANCEL_KEYS = 'VESTCANCEL-ae94f5';

jest.mock('lib', () => ({
  useGetAccount: () => ({ address: '' }),
  useGetIsLoggedIn: () => false
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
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
    identifier: 'FOXSY-5d5f3e',
    ticker: 'FOXSY',
    name: 'Foxsy',
    decimals: 18,
    verified: true
  }),
  historyOf: async () => [],
  keysCount: async () => 0,
  keyHolder: async (collection: string) =>
    collection === 'VESTCANCEL-ae94f5'
      ? 'erd1xvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvesfu7qws'
      : 'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7',
  outcomeOf: async () => ({ status: 'pending' })
}));
jest.mock('chain/mine', () => ({
  tokenVestings: async () => ({ list: [], count: 0 })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    // Vesting 10: 1,000,000 FOXSY, nothing claimed, not cancelled. Its claim
    // key is number 10 (VESTKEY-f56bea-0a); its cancel key is the 26th cancel
    // key ever made (VESTCANCEL-ae94f5-1a), since not every vesting has one.
    vesting: async (id: number) => ({
      id,
      creator: 'erd1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspavcaj',
      beneficiary:
        'erd1yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qjfjdy7',
      token: 'FOXSY-5d5f3e',
      total: 1_000_000n * 10n ** 18n,
      schedule: {
        start: 1_767_225_600,
        cliff: 1_767_225_600,
        cliffAmount: 0n,
        end: 1_767_225_600 + 1_000,
        curve: { kind: 'linear' }
      },
      cancelable: true,
      createdAt: 1_767_225_600,
      claimNonce: id,
      cancelNonce: 26,
      label: 'Advisors',
      claimed: 0n,
      cancelledAt: 0,
      vested: 200_000n * 10n ** 18n,
      claimable: 200_000n * 10n ** 18n,
      finalAmount: 1_000_000n * 10n ** 18n,
      refunded: 0n,
      timestamp: 1_767_225_600 + 200
    }),
    collections: async () => ({
      claim: 'VESTKEY-f56bea',
      cancel: 'VESTCANCEL-ae94f5'
    }),
    vestingCount: async () => 40,
    tokenTotals: async () => ({ deposited: 0n, claimed: 0n, refunded: 0n }),
    fee: async () => 100_000_000_000_000_000n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

const settle = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) await act(async () => undefined);
};

const pageOfVesting = async (id: number) => {
  jest.spyOn(Date, 'now').mockReturnValue((T + 200) * 1000);
  render(
    <MemoryRouter initialEntries={[`/v/${id}`]}>
      <Routes>
        <Route path='/v/:id' element={<VestingPage />} />
      </Routes>
    </MemoryRouter>
  );
  await settle();
  expect(screen.getByText('Keys and people')).toBeTruthy();
  return document.body.textContent ?? '';
};

describe('audit 6, red team: the key a vesting page names is the key on offer', () => {
  it('control: the site itself reads VESTKEY-f56bea-10 as the key of vesting 16', () => {
    expect(parseKeyId(`${CLAIM_KEYS}-10`)).toEqual({
      collection: CLAIM_KEYS,
      nonce: 16
    });
    expect(keyId(CLAIM_KEYS, 10)).toBe(`${CLAIM_KEYS}-0a`);
    expect(keyId(CANCEL_KEYS, 26)).toBe(`${CANCEL_KEYS}-1a`);
    // Pasted whole, the identifier goes to the key's own page, never to /v/10.
    expect(lookupTarget(`${CLAIM_KEYS}-10`)).toBe(`/k/${CLAIM_KEYS}-10`);
    // Only its last part, typed alone, is vesting 10.
    expect(lookupTarget('10')).toBe('/v/10');
  });

  it('control: the page of vesting 10 shows who holds its two keys', async () => {
    const text = await pageOfVesting(10);
    expect(text).toContain('Vesting #10');
    expect(document.body.innerHTML).toContain(HOLDER.slice(0, 8));
    expect(document.body.innerHTML).toContain(COLD.slice(0, 8));
  });

  it('FAILS: the page of vesting 10 names its keys by their identifiers', async () => {
    const text = await pageOfVesting(10);
    // What a wallet, an explorer and a marketplace show for these two keys.
    expect(text).toContain(`${CLAIM_KEYS}-0a`);
    expect(text).toContain(`${CANCEL_KEYS}-1a`);
  });

  it('FAILS: nothing on the page of vesting 10 reads as the key of vesting 16', async () => {
    const text = await pageOfVesting(10);
    // Today: "Claim key (VESTKEY-f56bea #10)". The key VESTKEY-f56bea-10 is
    // the one of vesting 16, and a buyer holding that identifier next to this
    // line sees the same collection and the same number.
    expect(text).not.toMatch(/VESTKEY-f56bea[\s#-]*10(?![0-9a-f])/i);
    // The cancel key: "VESTCANCEL-ae94f5 #26" is the key VESTCANCEL-ae94f5-1a,
    // while VESTCANCEL-ae94f5-26 is the 38th.
    expect(text).not.toMatch(/VESTCANCEL-ae94f5[\s#-]*26(?![0-9a-f])/i);
  });
});
