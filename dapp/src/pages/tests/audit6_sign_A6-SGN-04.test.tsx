// Audit 6, sign, A6-SGN-04. What a Ledger Stax, Flex or Apex P shows of the
// contract on a cancel, and the rule the guide gives for it.
//
// The guide's rule for a Ledger other than the two Nanos: what the screen
// shows of the contract must match the start of its form, and a claim shows at
// least 16 characters after the 20 every contract starts with (64 bits); if it
// does not, do not sign. The round that wrote it called 14 characters too few
// ("56 bits, a few thousand dollars of GPUs",
// ledger_check_guide_device_view.test.tsx).
//
// A cancel moves a key of the cancel collection, whose name is three
// characters longer, so the contract starts 6 characters later in the data
// and the 93 characters these Ledgers show end sooner: 16 characters after
// the 20 for cancel keys 1 to 255, 14 from key 256 on and 12 from key 65,536
// on. The guide gives the reader of a cancel no figure and no other check: a
// copy of the site that sends the cancel key to a look-alike contract sharing
// those 14 or 12 characters shows the very screen the real site shows, with
// no padding at all. Who holds the cancel key takes the unvested part.
//
// On mainnet the cancel keys are numbered 1 to 3 on 5 Dec 2026, so every
// cancel still shows 16. This starts with the 256th cancelable vesting.
//
// The premise tests pass today. The guide's test fails today and passes once
// the guide gives the reader of a cancel a rule that holds (the site's
// address, or not signing), or once the site builds a cancel so that these
// Ledgers show at least the 16 characters.

import { Address } from '@multiversx/sdk-core';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { contractAddress, keyCollections } from 'config';
import { VestingClient } from 'vesting/client';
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

/** MAX_DISPLAY_DATA_SIZE of the Ledger app on a Stax, a Flex and an Apex P. */
const TOUCH = 128;

/**
 * The app's Data screen after "[Size: n] " (verify_data in its
 * src/parse_tx.c): the data in base64, cut at the limit, "..." written over
 * the last four characters. For a claim of key 02df on devnet this gives the
 * 93 characters a Flex was photographed showing on 2 Nov 2026.
 */
const appShows = (data: string, limit: number) => {
  const encoded = Buffer.from(data).toString('base64');
  if (encoded.length <= limit) return data;
  return Buffer.from(encoded.slice(0, limit - 4) + 'Li4u', 'base64').toString();
};

/** Every contract's hexadecimal form starts with this. */
const COMMON = '00000000000000000500';
/** The characters after COMMON the guide asks a claim to show. */
const RUN = 16;

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const MAINNET_CONTRACT =
  'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu';
const MAINNET_CANCEL_KEY = 'VESTCANCEL-ae94f5';

const hexOf = (bech32: string) => Address.newFromBech32(bech32).toHex();

const cancelData = async (contract: string, key: string, nonce: number) => {
  const tx = await new VestingClient(contract, {} as any, '1').cancel(
    SENDER,
    key,
    [nonce]
  );
  return Buffer.from(tx.data).toString();
};

/** How many characters after COMMON the screen shows of the contract. */
const shownAfterCommon = (data: string, hex: string) => {
  const shown = appShows(data, TOUCH).replace(/\.\.\.$/, '');
  const at = data.indexOf(`@${hex}`) + 1;
  return Math.max(0, shown.length - at - COMMON.length);
};

const guideText = async () => {
  render(
    <MemoryRouter>
      <Guide />
    </MemoryRouter>
  );
  for (let i = 0; i < 4; i++) await act(async () => undefined);
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
};

/** The sentences on a Ledger: from where it says it shows only the start. */
const ledgerPassage = (text: string) => {
  const start = text.search(/A Ledger shows only the (start|beginning)/);
  expect(start).toBeGreaterThan(-1);
  const sentences = text.slice(start).split(/(?<=\.) /);
  let last = -1;
  sentences.slice(0, 12).forEach((sentence, i) => {
    if (/do not sign/.test(sentence)) last = i;
  });
  return sentences.slice(0, last < 0 ? 12 : last + 1);
};

const cancelNonces = [1, 0xff, 0x100, 0x2df, 0xffff, 0x10000, 0xffffff];

describe('A6-SGN-04 the premise (passes today): a cancel on a Stax, a Flex or an Apex P', () => {
  it('shows 16 characters after the common 20 up to key 255, then 14, then 12', async () => {
    const hex = hexOf(MAINNET_CONTRACT);
    const after = async (nonce: number) =>
      shownAfterCommon(
        await cancelData(MAINNET_CONTRACT, MAINNET_CANCEL_KEY, nonce),
        hex
      );
    expect(await after(1)).toBe(16);
    expect(await after(0xff)).toBe(16);
    expect(await after(0x100)).toBe(14);
    expect(await after(0xffff)).toBe(14);
    expect(await after(0x10000)).toBe(12);
  });

  it('a copy sending the cancel key to a contract that shares 14 characters gives the same screen, with no padding', async () => {
    const hex = hexOf(MAINNET_CONTRACT);
    // A look-alike that differs right after the 14 (about 2^56 tries to
    // find; 2^48 for the 12 a key numbered 65,536 or more shows).
    const copyHex = hex.slice(0, 20 + 14) + 'f'.repeat(64 - 34);
    const copy = Address.newFromHex(copyHex).toBech32();
    const real = await cancelData(MAINNET_CONTRACT, MAINNET_CANCEL_KEY, 0x2df);
    const fake = await cancelData(copy, MAINNET_CANCEL_KEY, 0x2df);
    expect(fake).not.toBe(real);
    expect(appShows(fake, TOUCH)).toBe(appShows(real, TOUCH));
    // The reader finds nothing to refuse: the key number does not start
    // with 00 and @01@ comes before the contract.
    expect(appShows(fake, TOUCH)).toContain(`@02df@01@${COMMON}`);
    // Control: on a claim of the same key number the two screens differ.
    const claim = async (contract: string) => {
      const tx = await new VestingClient(contract, {} as any, '1').claim(
        SENDER,
        'VESTKEY-f56bea',
        [0x2df]
      );
      return appShows(Buffer.from(tx.data).toString(), TOUCH);
    };
    expect(await claim(copy)).not.toBe(await claim(MAINNET_CONTRACT));
  });
});

describe('A6-SGN-04 what the guide tells the reader of a cancel', () => {
  it('control (passes today): the guide gives the claim its 16 characters and says not to sign without them', async () => {
    const passage = ledgerPassage(await guideText()).join(' ');
    expect(passage).toMatch(/any other Ledger a claim shows at least/);
    expect(passage).toMatch(/do not sign/);
  });

  it('a cancel that shows fewer than the 16 has a rule of its own', async () => {
    const hex = hexOf(contractAddress);
    let weakest = Infinity;
    for (const nonce of cancelNonces) {
      const data = await cancelData(
        contractAddress,
        keyCollections.cancel,
        nonce
      );
      weakest = Math.min(weakest, shownAfterCommon(data, hex));
    }
    // Once the site builds a cancel so that the 16 always show, the words
    // need not change.
    if (weakest >= RUN) return;
    const rule = ledgerPassage(await guideText()).filter((sentence) =>
      /\bcancel/.test(sentence)
    );
    // Today: the passage does not name the cancel at all.
    expect(rule.length).toBeGreaterThan(0);
    expect(
      rule.some((sentence) =>
        /site's address|do not sign|not enough|too little/.test(sentence)
      )
    ).toBe(true);
  });
});
