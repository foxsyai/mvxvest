// What the guides say once MetaMask is offered.
//
// - Connecting now signs a sign-in message (native auth, which MetaMask's Snap
//   needs): "signs nothing" is no longer true.
// - MetaMask's sign-in window names the Snap's page, not mvxvest.io, so the
//   address bar is the check there; each site names its own network's Snap
//   page (mvxsafe's audit of 6 Nov 2026, WRD-01).
// - MetaMask's window shows the whole data (the Snap's dialog: To, Method,
//   Send and the data in full): for a claim, a cancel and a token's vesting the
//   contract is there in the hexadecimal form the box shows, so the reader
//   compares all of it. For an EGLD vesting the data does not hold the contract
//   and MetaMask shows it shortened, as To: there the site's address counts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fallbackNetworkConfigurations } from '@multiversx/sdk-dapp/out/constants/network.constants';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { environment } from 'config';
import { Guide } from '../Guide';

jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 100_000_000_000_000_000n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

const snapHost = new URL(
  fallbackNetworkConfigurations[
    String(environment) as keyof typeof fallbackNetworkConfigurations
  ].iframeWalletAddress!
).host;

const guideText = async () => {
  render(
    <MemoryRouter>
      <Guide />
    </MemoryRouter>
  );
  for (let i = 0; i < 4; i++) await act(async () => undefined);
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
};

const beneficiaryGuide = () =>
  readFileSync(
    join(__dirname, '..', '..', '..', 'docs', 'beneficiary-guide.html'),
    'utf8'
  )
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ');

describe('How it works, with MetaMask offered', () => {
  it('names MetaMask among the wallets, on a computer', async () => {
    const text = await guideText();
    expect(text).toMatch(/MetaMask/);
    expect(text).toMatch(
      /MetaMask[^.]*on a computer|on a computer[^.]*MetaMask/
    );
  });

  it('says connecting signs a sign-in message, not "nothing"', async () => {
    const text = await guideText();
    expect(text).not.toMatch(/Connecting[^.]*signs nothing/);
    expect(text).toMatch(/sign-in message/);
  });

  it(`names this network's Snap page (${snapHost}) and points to the address bar`, async () => {
    const text = await guideText();
    expect(text).toContain(snapHost);
    expect(text).toMatch(
      new RegExp(
        `${snapHost.replace(/\./g, '\\.')}[^.]*not mvxvest|address bar`
      )
    );
  });

  it('tells a MetaMask reader to compare the whole contract in the data', async () => {
    const text = await guideText();
    expect(text).toMatch(/MetaMask[^.]*(whole|all of the|in full)[^.]*data/);
  });

  it('keeps the site address as the check for an EGLD vesting in MetaMask', async () => {
    const text = await guideText();
    expect(text).toMatch(/EGLD vesting[^.]*MetaMask|MetaMask[^.]*EGLD vesting/);
  });
});

describe('The guide for beneficiaries, with MetaMask offered', () => {
  it('names MetaMask, the Snap page and the whole data', () => {
    const text = beneficiaryGuide();
    expect(text).toMatch(/MetaMask/);
    expect(text).toContain('snap.multiversx.com');
    expect(text).toMatch(/MetaMask[^.]*(whole|in full)[^.]*data/);
  });
});
