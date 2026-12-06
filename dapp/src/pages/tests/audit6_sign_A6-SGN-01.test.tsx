// Audit 6, sign, A6-SGN-01. What a Ledger Nano S Plus or a Nano X shows of a
// transaction's data, and what both guides tell their reader to do with it.
//
// Both guides rest on one figure: that the MultiversX app on a Nano S Plus or
// a Nano X keeps the first 64 characters of the data
// (ledger_check_guide_device_view.test.tsx, NANO = 64). The app's limit
// (MAX_DISPLAY_DATA_SIZE in its src/constants.h: 64 when built with HAVE_BAGL,
// which is how the Nano S Plus and the Nano X are built, 128 for a Stax, a
// Flex and an Apex P) counts the data as the wallet sends it to the device, in
// base64, and the app writes "..." over the last four of those characters
// (verify_data in its src/parse_tx.c). In characters of the data that is
// 64 / 4 * 3 - 3 = 45 on the two Nanos and 128 / 4 * 3 - 3 = 93 on the others.
// The 93 is what a Flex was photographed showing on 2 Nov 2026. A limit
// counted in characters of the data would have shown that claim whole.
//
// With 45 characters:
// - one key, a claim or a cancel: the screen ends before the key's number.
//   Nothing of the contract shows, not "the zeros every contract starts with".
// - several keys, a vesting of a token that pays the EGLD fee, a batch: the
//   screen ends 4 characters after the 20 every contract starts with. A
//   contract matching those 4 is found in about 65,000 tries. Both guides tell
//   this reader that what the screen shows of the contract must match the
//   start of the form, and they send only the reader of one key to the site's
//   address.
//
// So a copy of the site that sends several keys, or the tokens of a new
// vesting, to its own look-alike contract shows a Nano reader the very screen
// the real site shows, and the guides call that screen the check.
//
// The premise tests pass today. The guides' tests fail today and pass once
// both guides say what the two Nanos show and make the site's address the
// check that counts there for several keys and for a token's vesting too.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, AddressComputer } from '@multiversx/sdk-core';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

/** MAX_DISPLAY_DATA_SIZE in the app, in base64 characters. */
const NANO = 64; // Nano S Plus and Nano X (HAVE_BAGL)
const TOUCH = 128; // Stax, Flex, Apex P

/**
 * The app's Data screen after "[Size: n] ", as verify_data builds it: the
 * data in base64, cut at the limit, "..." ("Li4u") written over the last four.
 */
const appShows = (data: string, limit: number) => {
  const encoded = Buffer.from(data).toString('base64');
  if (encoded.length <= limit) return data;
  return Buffer.from(encoded.slice(0, limit - 4) + 'Li4u', 'base64').toString();
};

/** Every contract's hexadecimal form starts with this. */
const COMMON = '00000000000000000500';

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const DEVNET_CONTRACT =
  'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp';
const MAINNET_CONTRACT =
  'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu';
const CLAIM_KEY = 'VESTKEY-f56bea';
const CANCEL_KEY = 'VESTCANCEL-ae94f5';
const FEE = 100_000_000_000_000_000n;
const T = 1_767_225_600;
const schedule = {
  start: T,
  cliff: T,
  cliffAmount: 0n,
  end: T + 3_600,
  curve: { kind: 'linear' as const }
};

const hexOf = (bech32: string) => Address.newFromBech32(bech32).toHex();
const hexText = (text: string) => Buffer.from(text).toString('hex');
const client = (contract: string) =>
  new VestingClient(contract, {} as any, '1');
const dataOf = (tx: { data: Uint8Array }) => Buffer.from(tx.data).toString();

const keysData = async (
  contract: string,
  fn: 'claim' | 'cancel',
  key: string,
  nonces: number[]
) => dataOf(await client(contract)[fn](SENDER, key, nonces));

const tokenVesting = async (contract: string) =>
  dataOf(
    await client(contract).create(
      SENDER,
      'FOXSY-5d5f3e',
      { beneficiary: SENDER, total: 10n ** 18n, schedule },
      false,
      '',
      FEE,
      10
    )
  );

const tokenBatch = async (contract: string) =>
  dataOf(
    await client(contract).createBatch(
      SENDER,
      'FOXSY-5d5f3e',
      [
        { beneficiary: SENDER, total: 10n ** 18n, schedule },
        { beneficiary: SENDER, total: 2n * 10n ** 18n, schedule }
      ],
      true,
      'Team',
      FEE,
      10
    )
  );

/**
 * A contract address no one holds a key for: the one a made-up account (32
 * bytes of 01) would deploy with its 58,972nd transaction. A plain loop over
 * the nonce found it in 3.5 seconds: it shares with the mainnet contract the
 * 24 characters a Nano shows.
 */
const lookAlike = () =>
  new AddressComputer()
    .computeContractAddress(new Address(Buffer.alloc(32, 1)), 58_972n)
    .toBech32();

const guideText = async () => {
  render(
    <MemoryRouter>
      <Guide />
    </MemoryRouter>
  );
  for (let i = 0; i < 4; i++) await act(async () => undefined);
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
};

const beneficiaryText = () =>
  readFileSync(
    join(__dirname, '..', '..', '..', 'docs', 'beneficiary-guide.html'),
    'utf8'
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/\s+/g, ' ');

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

/** The sentences that send the reader of a Nano S Plus or X to the site's address. */
const nanoRule = (passage: string[]) =>
  passage.filter(
    (sentence) =>
      /Nano S Plus/.test(sentence) &&
      /Nano X/.test(sentence) &&
      /site's address/.test(sentence)
  );

/** A rule that also holds when the data starts with MultiESDTNFTTransfer@. */
const coversSeveral = (sentence: string) =>
  (/several keys|more than one key/.test(sentence) && /token/.test(sentence)) ||
  /(every|any|all|whatever)[^.;]*(transaction|of these|of them)/.test(sentence);

const keyNonces = [1, 0x2df, 0xffff, 0x10000, 0xffffffff];

describe('A6-SGN-01 the premise (passes today): what the app keeps of the data', () => {
  it('the app as read here shows what the Flex was photographed showing', async () => {
    const data = await keysData(
      DEVNET_CONTRACT,
      'claim',
      'VESTKEY-8f217c',
      [0x2df]
    );
    expect(appShows(data, TOUCH)).toBe(
      'ESDTNFTTransfer@564553544b45592d386632313763@02df@01@00000000000000000500eda3c303c22c4cf1a240...'
    );
  });

  it('a limit counted in characters of the data would have shown that claim whole', async () => {
    const data = await keysData(
      DEVNET_CONTRACT,
      'claim',
      'VESTKEY-8f217c',
      [0x2df]
    );
    // 128 characters: not more than 128, so no cut and no "...".
    expect(data).toHaveLength(TOUCH);
    expect(appShows(data, TOUCH)).toHaveLength(96);
  });

  it('a Stax, a Flex or an Apex P shows 36 characters of the contract on every claim of one key', async () => {
    const hex = hexOf(MAINNET_CONTRACT);
    for (const nonce of keyNonces) {
      const data = await keysData(MAINNET_CONTRACT, 'claim', CLAIM_KEY, [
        nonce
      ]);
      expect(appShows(data, TOUCH)).toContain(`@01@${hex.slice(0, 36)}`);
    }
  });

  it('a Nano S Plus or X ends one key before the key number: nothing of the contract', async () => {
    for (const nonce of keyNonces) {
      const claim = await keysData(MAINNET_CONTRACT, 'claim', CLAIM_KEY, [
        nonce
      ]);
      expect(appShows(claim, NANO)).toBe(
        `ESDTNFTTransfer@${hexText(CLAIM_KEY)}@...`
      );
      const cancel = await keysData(MAINNET_CONTRACT, 'cancel', CANCEL_KEY, [
        nonce
      ]);
      const shown = appShows(cancel, NANO);
      expect(shown).toHaveLength(45 + 3);
      expect(`ESDTNFTTransfer@${hexText(CANCEL_KEY)}`).toContain(
        shown.slice(0, 45)
      );
    }
  });

  it('a Nano S Plus or X ends several keys and a token vesting 4 characters after the 20 every contract shares', async () => {
    const hex = hexOf(MAINNET_CONTRACT);
    const fifty = Array.from({ length: 50 }, (_, i) => i + 1);
    for (const data of [
      await keysData(MAINNET_CONTRACT, 'claim', CLAIM_KEY, [0x2df, 0xffff]),
      await keysData(MAINNET_CONTRACT, 'claim', CLAIM_KEY, fifty),
      await tokenVesting(MAINNET_CONTRACT),
      await tokenBatch(MAINNET_CONTRACT)
    ]) {
      expect(appShows(data, NANO)).toBe(
        `MultiESDTNFTTransfer@${COMMON}${hex.slice(20, 24)}...`
      );
      // The other Ledgers show the whole contract there.
      expect(appShows(data, TOUCH)).toContain(`MultiESDTNFTTransfer@${hex}@`);
    }
  });

  it("a copy sending the keys or the tokens to a look-alike contract gives a Nano the real site's screen", async () => {
    const copy = lookAlike();
    expect(hexOf(copy)).not.toBe(hexOf(MAINNET_CONTRACT));
    expect(hexOf(copy).slice(0, 24)).toBe(hexOf(MAINNET_CONTRACT).slice(0, 24));
    const both = async (build: (contract: string) => Promise<string>) => ({
      real: await build(MAINNET_CONTRACT),
      copy: await build(copy)
    });
    for (const pair of [
      await both((contract) =>
        keysData(contract, 'claim', CLAIM_KEY, [0x2df, 0xffff])
      ),
      await both(tokenVesting),
      await both(tokenBatch)
    ]) {
      expect(pair.copy).not.toBe(pair.real);
      expect(appShows(pair.copy, NANO)).toBe(appShows(pair.real, NANO));
      // Control: a Stax, a Flex or an Apex P shows the difference.
      expect(appShows(pair.copy, TOUCH)).not.toBe(appShows(pair.real, TOUCH));
    }
  });
});

describe('A6-SGN-01 what the guides tell the reader of a Nano S Plus or a Nano X', () => {
  it('control (passes today): both guides send the reader of one key to the site address', async () => {
    for (const text of [await guideText(), beneficiaryText()])
      expect(nanoRule(ledgerPassage(text)).length).toBeGreaterThan(0);
  });

  it('How it works does not say one key ends inside the zeros of the contract', async () => {
    const passage = ledgerPassage(await guideText()).join(' ');
    expect(passage).not.toMatch(/ends inside the zeros/);
  });

  it('How it works makes the site address the check for several keys and a token vesting too', async () => {
    const rule = nanoRule(ledgerPassage(await guideText()));
    expect(rule.some(coversSeveral)).toBe(true);
  });

  it('the guide for beneficiaries does not say one key ends inside the zeros of the contract', () => {
    const passage = ledgerPassage(beneficiaryText()).join(' ');
    expect(passage).not.toMatch(/ends inside the zeros/);
  });

  it('the guide for beneficiaries makes the site address the check for several keys too', () => {
    const rule = nanoRule(ledgerPassage(beneficiaryText()));
    expect(
      rule.some(
        (sentence) =>
          /several keys|more than one key/.test(sentence) ||
          coversSeveral(sentence)
      )
    ).toBe(true);
  });
});
