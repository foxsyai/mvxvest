// What the guides say once MetaMask is offered.
//
// - Connecting now signs a sign-in message (native auth, which MetaMask's Snap
//   needs): "signs nothing" is no longer true.
// - MetaMask's sign-in window names the Snap's page, not mvxvest.io, so the
//   address bar is the check there; each site names its own network's Snap
//   page (mvxsafe's audit of 6 Nov 2026, WRD-01).
// - MetaMask's window (the Snap's dialog: To, Method, Send and Data) shows the
//   whole data only of a claim or a cancel with one key: there the contract is
//   in the hexadecimal form the box shows, so the reader compares all of it.
//   For several keys and a token vesting that pays the EGLD fee (a
//   MultiESDTNFTTransfer) the Snap shows one block per transfer, its Data only
//   token@nonce@amount; any other vesting goes to the contract itself, so its
//   data has no contract. In each the contract is only To, shortened: there
//   the site's address counts (seventh audit, A7-TXT-01,
//   audit7_TXT-01_metamask_data.test.tsx).
// - Seen in MetaMask 13.60 with the Snap on devnet (7 Dec 2026): the Data box
//   of one key is folded after four lines, and the end of the contract only
//   shows after "more". Its Fee line prices all the gas at the full rate:
//   0.0057 EGLD for a claim the network charged 0.00033 for.
// - MetaMask with a guarded account works (devnet, 8 and 9 Dec 2026): after
//   MetaMask signs, the network's MultiversX web wallet (wallet.multiversx.com
//   on mainnet, devnet-wallet.multiversx.com on devnet) opens for the code, so
//   the guide names that page and its address bar as the check
//   (metamask_guarded_account_guide.test.ts).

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

const walletHost = new URL(
  fallbackNetworkConfigurations[
    String(environment) as keyof typeof fallbackNetworkConfigurations
  ].walletAddress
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

  it('tells a MetaMask reader to compare the whole contract in the data for one key only', async () => {
    const text = await guideText();
    expect(text).toMatch(/MetaMask shows the whole data[^.]*with one key/);
    expect(text).toMatch(/names the contract in full[^.]*compare all of it/);
    expect(text).not.toMatch(/MetaMask shows the whole data(?![^.]*one key)/);
    expect(text).toMatch(/with one key[^.]*press more to see the end/);
  });

  it("says MetaMask's Fee line reads many times what the network charges", async () => {
    const text = await guideText();
    expect(text).toMatch(
      /MetaMask's Fee line prices all the gas at the full rate[^.]*many times what the network charges/
    );
  });

  it('says the other wallets work with guarded accounts', async () => {
    const text = await guideText();
    expect(text).toMatch(/guarded accounts included/);
  });

  it(`names this network's web wallet (${walletHost}) for the code of a guarded account`, async () => {
    const text = await guideText();
    expect(text).toMatch(/A guarded account works with MetaMask as well/);
    expect(text).toContain(`opens in a new window at ${walletHost},`);
    expect(text).toMatch(
      /Check that address in its address bar before you type the code/
    );
  });

  it('keeps the site address as the check for several keys and creating a vesting in MetaMask', async () => {
    const text = await guideText();
    expect(text).toMatch(
      /several keys[^.]*creating a vesting[^.]*MetaMask[^.]*not hold the contract/
    );
    expect(text).toMatch(
      /MetaMask shows it only shortened, as To: there the site's address is the check/
    );
  });
});

describe('The guide for beneficiaries, with MetaMask offered', () => {
  it('names MetaMask, the Snap page and that MetaMask shows the contract for one key only', () => {
    const text = beneficiaryGuide();
    expect(text).toMatch(/MetaMask/);
    expect(text).toContain('snap.multiversx.com');
    expect(text).toMatch(
      /shows the transaction's data, as MetaMask does for one key, shows the contract there in hexadecimal/
    );
    expect(text).not.toMatch(/MetaMask[^.]*whole[^.]*data/);
  });
});
