/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://mvxvest.example/guide"}
 */
// Sixth audit, fork (A6-FRK-05): the site never notices that it is served from
// another address than its own.
//
// This file runs with the page at https://mvxvest.example/guide (.example is a
// reserved name: nobody can own it), as a copy of the built site would be at
// any other address: a mirror of the files, or a build of a copy of the
// repository that nobody adapted.
//
// The guide says "The real site is only at mvxvest.io: a copy elsewhere can
// show the same pages, this box included. [...] Look at the address bar before
// you connect." The banner at the top says "Do not sign anything until
// mvxvest.io explains the change". Both are printed wherever the page is
// served from, and nothing compares them with the one thing the page knows
// for certain about itself: its own address (window.location). So on
// mvxvest.example every page reads exactly as on mvxvest.io, the box that
// vouches for the contract included, and the reader is left to notice the
// address bar alone.
//
// Whoever copies the files as they are, the cheapest way to make a look-alike,
// gets a page that vouches for itself. And whoever runs their own copy in good
// faith and changes nothing but the contract tells their users that the real
// site is somewhere else.
//
// No code stops someone who edits the page (they remove any check): that is
// inherent. What the site can do is say so by default: the address it was
// built for is a constant, and a page served from another one (not a local
// preview) says at the top that it is not mvxvest.io and names where it is.
// Then only a copy that someone deliberately changed is silent, and a copy
// made in good faith must name its own address to be quiet.
//
// Expected once fixed: on a host that is neither the one the build names nor a
// local one, an alert names the host and says this is not the site the pages
// speak of. The controls pass today.
//
//   cd dapp && npx jest src/components/shell/tests/audit6_fork_A6-FRK-05.test.tsx

import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Guide } from 'pages/Guide';
import { Layout } from '../Layout';

jest.mock('lib', () => ({
  useGetIsLoggedIn: () => false,
  useGetAccount: () => ({ address: '' }),
  getAccountProvider: () => ({ logout: async () => undefined }),
  UnlockPanelManager: {
    init: () => ({ openUnlockPanel: () => undefined })
  }
}));
jest.mock('lib/sdkDapp/sdkDapp.constants', () => ({ ALLOWED_WALLETS: [] }));
// The chain agrees with the build: the code and the owner are the ones the
// config names, so the banner has nothing to say about them.
jest.mock('chain/network', () => {
  const config = jest.requireActual('config');
  return {
    networkName: 'mainnet',
    explorerUrl: 'https://explorer.multiversx.com',
    apiUrl: 'https://api.multiversx.com',
    api: async () => ({
      codeHash: Buffer.from(config.contractCodeHashes[0], 'hex').toString(
        'base64'
      ),
      ownerAddress: config.ownerMultisig
    })
  };
});
jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 10n ** 17n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true,
    collections: async () => jest.requireActual('config').keyCollections
  }
}));

const page = async () => {
  render(
    <MemoryRouter>
      <Layout>
        <Guide />
      </Layout>
    </MemoryRouter>
  );
  for (let i = 0; i < 8; i++) await act(async () => undefined);
  return {
    text: document.body.textContent ?? '',
    alerts: screen
      .queryAllByRole('alert')
      .map((alert) => alert.textContent ?? '')
  };
};

describe('A6-FRK-05: the built site, served from an address that is not its own', () => {
  it('control: this page is at mvxvest.example and reads as the real one', async () => {
    expect(window.location.hostname).toBe('mvxvest.example');
    const { text } = await page();
    expect(text).toMatch(/Check that it is the real mvxvest/);
    expect(text).toMatch(/The real site is only at mvxvest\.io/);
    expect(text).toMatch(/Look at the address bar\s+before you connect/);
  });

  it('says at the top that this address is not the site it speaks of', async () => {
    const { alerts } = await page();
    // Today: no alert at all. The page knows its own address and says nothing.
    expect(alerts.join(' | ')).toMatch(/mvxvest\.example/);
    expect(alerts.join(' | ')).toMatch(
      /not\b.*mvxvest\.io|mvxvest\.io\b.*\bnot\b|a copy/i
    );
  });
});
