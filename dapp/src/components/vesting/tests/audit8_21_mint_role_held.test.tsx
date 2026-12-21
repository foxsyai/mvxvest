// Eighth audit, nr 21: an issuer gives an address the mint role and then turns
// the settings off. Every flag of the token is off, so the page said nothing of
// its issuer at all, though an address can still mint any amount. The API lists
// who holds which role; the transfer role was read from there, the mint role
// was not.

import { render } from '@testing-library/react';
import { tokenInfo } from 'chain/reads';
import { IssuerPowers } from '../TokenTrust';

let mockToken: Record<string, unknown> = {};
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com',
  api: async () => mockToken
}));

const HOLDER = 'erd1cn8w9h2gfks6fglhxcmfka5w98hym47s0w8r9y4nqq9syh3ddfvsr0ljwe';
const shownWith = async (roles: unknown) => {
  // No flag set: the issuer turned everything off.
  mockToken = { ticker: 'TEAMX', name: 'TeamX', decimals: 18, roles };
  const { container } = render(
    <IssuerPowers token={await tokenInfo('TEAMX-a1b2c3')} />
  );
  return container.textContent ?? '';
};

describe('a mint role given before the settings were turned off', () => {
  it('is said', async () => {
    expect(
      await shownWith([{ address: HOLDER, roles: ['ESDTRoleLocalMint'] }])
    ).toMatch(/TEAMX has a mint role set.*mint any amount/);
  });

  it.each([
    ['no roles', undefined],
    ['a burn role only', [{ address: HOLDER, roles: ['ESDTRoleLocalBurn'] }]]
  ])('nothing is said with %s', async (_name, roles) => {
    expect(await shownWith(roles)).toBe('');
  });
});
