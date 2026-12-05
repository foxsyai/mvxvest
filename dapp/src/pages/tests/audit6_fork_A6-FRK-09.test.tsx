// Sixth audit, fork (A6-FRK-09): what the site gives a holder against a fake
// "new version" of mvxvest.
//
// The oldest trick against holders of anything on a chain: "mvxvest moved to
// version 5: connect at <another address> and send your claim key to the new
// contract to keep your vesting". A claim key is a bearer NFT, so a key sent
// anywhere is the vesting given away, and no code can take it back.
//
// The guide explains that the owners can upgrade the contract and that "an
// upgrade is a vote of the multisig and replaces the code". It does not say
// the one thing that makes the trick fail: an upgrade replaces the code AT THE
// SAME ADDRESS and every key stays what it is, so there is never a new
// contract, a new site or a new key to move to, and nobody will ever ask a
// holder to send a key or sign anything for it. The sentence "Nobody from
// mvxvest will ever ask for your secret words or your keys" exists, but only
// in the beneficiaries' PDF; the site itself never says it, not even where it
// sends a holder with a stuck payout to a public issue tracker.
//
// Expected once fixed: the guide says both, in plain words. The control passes
// today.
//
//   cd dapp && npx jest src/pages/tests/audit6_fork_A6-FRK-09.test.tsx

import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Guide } from '../Guide';

jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 10n ** 17n,
    tokenFee: async () => 10,
    isKeyStamping: async () => true
  }
}));

/** A sentence of the page (text between full stops) that matches every part. */
const sentenceWith = (text: string, ...parts: RegExp[]) =>
  text
    .split(/[.!?]\s/)
    .some((sentence) => parts.every((part) => part.test(sentence)));

const guide = async () => {
  const view = render(
    <MemoryRouter>
      <Guide />
    </MemoryRouter>
  );
  for (let i = 0; i < 6; i++) await act(async () => undefined);
  const text = (document.body.textContent ?? '').replace(/\s+/g, ' ');
  view.unmount();
  return text;
};

describe('A6-FRK-09: the guide against a fake "new version"', () => {
  it('control: it says that the owners can upgrade and where the real site is', async () => {
    const text = await guide();
    expect(
      sentenceWith(
        text,
        /upgrade/i,
        /vote of the multisig/i,
        /replaces the code/i
      )
    ).toBe(true);
    expect(text).toMatch(/The real site is only at mvxvest\.io/);
  });

  it('says that an upgrade keeps the address and the keys: there is nothing to move to', async () => {
    const text = await guide();
    // Today: "An upgrade is a vote of the multisig and replaces the code",
    // and nothing about the address or the keys staying.
    expect(
      sentenceWith(
        text,
        /upgrade|new version/i,
        /same (address|contract)|address (stays|never changes|does not change)|keys? (stay|keep|remain)|nothing to (move|migrate)|never (need|have|asked) to (move|send|migrate)/i
      )
    ).toBe(true);
  });

  it('says on the site itself that nobody will ask for a key, secret words or a signature', async () => {
    const text = await guide();
    // Today: only the beneficiaries' PDF says it.
    expect(
      sentenceWith(
        text,
        /nobody|no one|never/i,
        /\bask/i,
        /\bkeys?\b|secret|seed|phrase/i
      )
    ).toBe(true);
  });
});
