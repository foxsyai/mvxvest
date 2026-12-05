// Sixth audit, red team (A6-RED-02): where the site sends a holder whose
// payout was refused, and what it tells them on the way.
//
// A payout refused at a frozen wallet is held by the contract, and only the
// owners' multisig can send it on. The notice says so and sends the holder to
// the repository's public issues "with the link to the transaction". From the
// announcement on, anyone can answer there. The holder arrives with money
// stuck and a public transaction that proves it: the reader a fake helper
// waits for ("write to support here", "connect your wallet to release it",
// "send your secret words to verify"). The beneficiaries' PDF says that
// nobody from mvxvest will ever ask for secret words or keys; the notice that
// sends people to the public page does not, and nothing on the site does.
//
// (The other half, that the owners' runbook takes the new recipient from
// whoever asks, is scripts/src/audit6_redteam_A6-RED-02.test.ts.)
//
// The link itself goes to the list of everyone's issues, where the newest
// titles are whatever a stranger wrote last ("Stuck payout? Use the recovery
// tool at ..."): the first thing the holder reads there is not the team's.
//
// Expected once fixed: the notice itself says that nobody will ask for secret
// words or keys, so that whoever does is not the team; and its link opens a
// new issue (the form), not the list of other people's.
//
// The control passes on ea6ca29; the two tests marked FAILS fail there.

import { render } from '@testing-library/react';
import { RefusedNotice } from '../Refused';

jest.mock('chain/reads', () => ({ refusedPayouts: async () => [] }));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com'
}));

/** A claim of vesting 7 whose FOXSY was refused at the wallet (version 4). */
const refusedClaim = {
  status: 'fail' as const,
  bounced: 'claimed' as const,
  refusal: {
    tokens: [{ token: 'FOXSY-5d5f3e', ids: [7] }],
    keys: [],
    paid: []
  }
};

/** A sentence of the notice that matches every part. */
const sentenceWith = (text: string, ...parts: RegExp[]) =>
  text
    .split(/(?<=[.:;])\s+/)
    .some((sentence) => parts.every((part) => part.test(sentence)));

const notice = () => {
  const { container } = render(<RefusedNotice outcome={refusedClaim} />);
  return container;
};

describe('audit 6, red team: a holder sent to the public issues', () => {
  it('control: is told the contract holds it, that only the owners can send it on, and where to ask', () => {
    const container = notice();
    const text = container.textContent ?? '';
    expect(text).toMatch(/held by the contract/);
    expect(text).toMatch(/only the owners.? multisig can send it on/);
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toMatch(
      /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues(\/new\b.*)?$/
    );
  });

  it('FAILS: lands on a new issue, not on the list of what strangers wrote', () => {
    const link = notice().querySelector('a');
    expect(link?.getAttribute('href')).toMatch(
      /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/new\b/
    );
  });

  it('FAILS: is told that nobody will ask for secret words or keys', () => {
    const text = notice().textContent ?? '';
    expect(
      sentenceWith(
        text,
        /\b(nobody|no one|never)\b/i,
        /secret words|seed|private key|keystore|your keys?\b/i
      )
    ).toBe(true);
  });
});
