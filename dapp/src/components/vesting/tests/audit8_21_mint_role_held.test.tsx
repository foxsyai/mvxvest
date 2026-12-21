// Eighth audit, nr 21: an issuer gives an address the mint role and then turns
// the settings off. Every flag of the token is off, so the page said nothing of
// its issuer at all, though an address can still mint any amount. The API lists
// who holds which role; the transfer role was read from there, the mint role
// was not.

import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { tokenInfo } from 'chain/reads';
import { IssuerPowers } from '../TokenTrust';

let mockToken: Record<string, unknown> = {};
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com',
  api: async () => mockToken
}));

const HOLDER = 'erd1cn8w9h2gfks6fglhxcmfka5w98hym47s0w8r9y4nqq9syh3ddfvsr0ljwe';
const CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
const shownWith = async (roles: unknown) => {
  // No flag set: the issuer turned everything off.
  mockToken = { ticker: 'TEAMX', name: 'TeamX', decimals: 18, roles };
  const { container } = render(
    <MemoryRouter>
      <IssuerPowers token={await tokenInfo('TEAMX-a1b2c3')} />
    </MemoryRouter>
  );
  return container;
};
const textOf = async (roles: unknown) =>
  (await shownWith(roles)).textContent ?? '';
const holdersOf = async (roles: unknown) =>
  [...(await shownWith(roles)).querySelectorAll('a[title]')].map((a) =>
    a.getAttribute('title')
  );

describe('a mint role given before the settings were turned off', () => {
  it('is said', async () => {
    expect(
      await textOf([{ address: HOLDER, roles: ['ESDTRoleLocalMint'] }])
    ).toMatch(/TEAMX has a mint role set.*mint any amount/);
  });

  // The review of the eighth audit's repairs: the sentence named no one, and
  // said "any amount" of a smart contract too, which mints only what its code
  // allows (a bridge, for one). The reader is shown who holds it.
  it('names a wallet that holds it, which can mint any amount', async () => {
    const roles = [{ address: HOLDER, roles: ['ESDTRoleLocalMint'] }];
    expect(await textOf(roles)).toMatch(
      /the address .* holds it and can mint any amount/
    );
    expect(await holdersOf(roles)).toEqual([HOLDER]);
  });

  it('names a smart contract that holds it, which mints what its code allows', async () => {
    const roles = [
      { roles: ['ESDTRoleBurnForAll'] },
      { address: CONTRACT, roles: ['ESDTRoleLocalBurn', 'ESDTRoleLocalMint'] }
    ];
    const text = await textOf(roles);
    expect(text).toMatch(
      /the smart contract .* holds it and mints as much as its code allows/
    );
    expect(text).not.toMatch(/any amount/);
    expect(await holdersOf(roles)).toEqual([CONTRACT]);
  });

  it('names each holder', async () => {
    const roles = [
      { address: CONTRACT, roles: ['ESDTRoleLocalMint'] },
      { address: HOLDER, roles: ['ESDTRoleLocalMint'] }
    ];
    expect(await holdersOf(roles)).toEqual([CONTRACT, HOLDER]);
  });

  it.each([
    ['no roles', undefined],
    ['a burn role only', [{ address: HOLDER, roles: ['ESDTRoleLocalBurn'] }]]
  ])('nothing is said with %s', async (_name, roles) => {
    expect(await textOf(roles)).toBe('');
  });
});
