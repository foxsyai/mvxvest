// Seventh audit (MetaMask change), A7-TXT-01: what the guides say MetaMask
// shows is true for one key and untrue for several keys and for a token's
// vesting.
//
// How it works says: "MetaMask shows the whole data, under To, Method and Send.
// For a claim, a cancel and a vesting of a token that pays the EGLD fee the
// data names the contract in full, in the hexadecimal form above: compare all
// of it." The guide for beneficiaries says: "MetaMask shows the whole data."
//
// The MultiversX Snap (npm @multiversx/metamask-snap 2.0.0, dist/bundle.js,
// the SIGN_TRANSACTIONS handler) does not show the data of a
// MultiESDTNFTTransfer. It draws one block per transfer (To, Method, Send,
// Type, Data), and for a MultiESDTNFTTransfer the Data of each block is only
// that transfer's own piece, `token@nonce@amount` in hexadecimal. The contract
// in hexadecimal is in none of them, nor are the arguments of the call: for a
// token's vesting the beneficiary, the amount each gets and the schedule are
// not on MetaMask's screen at all. The contract appears only as To, cut short.
//
// mvxvest builds a MultiESDTNFTTransfer for a claim or a cancel of several keys
// (My vestings claims up to 50 keys of a token at once) and for EVERY vesting of
// a token that pays the EGLD fee (the token and the fee are two transfers).
// So a reader told to "compare all of it" finds no contract to compare: either
// a real claim is refused, or the reader learns the check does not matter.
//
// `snapBlocks` below is the Snap's own routine, transcribed from that bundle
// (names changed, the token lookups through the API left out: they only add a
// name and decimals). The transactions are the ones the app's own client
// builds.
//
// Corrected with the fix: "MetaMask shows the whole data" counts as the claim
// only when the sentence does not limit it to one key, for which it is true.
// And the guides must say the truth, not only stop saying the untrue: the
// contract in the data for one key, and for several keys and every vesting
// only shortened, as To, with the site's address as the check.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, Transaction } from '@multiversx/sdk-core';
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

// ---------------------------------------------------------------- the Snap

interface Metadata {
  sender: string;
  receiver: string;
  value: bigint;
  functionName?: string;
  functionArgs?: string[];
  transfers?: { value: bigint; properties: Record<string, string> }[];
}

const hexToString = (hex: string) => Buffer.from(hex, 'hex').toString('ascii');
const hexToBigInt = (hex: string) => (hex ? BigInt('0x' + hex) : 0n);
const isArgument = (arg: string) =>
  !/[^a-f0-9]/gi.test(arg) && arg.length % 2 === 0;
const bech32 = (hex: string) => new Address(Buffer.from(hex, 'hex')).toBech32();

/** @multiversx/sdk-transaction-decoder 2.0.0, getTransactionMetadata, as bundled. */
const metadataOf = (plain: {
  sender: string;
  receiver: string;
  value: string;
  data?: string;
}): Metadata => {
  const normal: Metadata = {
    sender: plain.sender,
    receiver: plain.receiver,
    value: BigInt(plain.value)
  };
  if (!plain.data) return { ...normal, functionName: 'transfer' };
  const parts = Buffer.from(plain.data, 'base64').toString('binary').split('@');
  const args = parts.slice(1);
  if (args.every(isArgument)) {
    normal.functionName = parts[0];
    normal.functionArgs = args;
  }
  // getEsdtTransactionMetadata
  if (normal.functionName === 'ESDTTransfer' && args.length >= 2) {
    const value = hexToBigInt(args[1]);
    return {
      sender: normal.sender,
      receiver: normal.receiver,
      value,
      ...(args.length > 2
        ? { functionName: hexToString(args[2]), functionArgs: args.slice(3) }
        : {}),
      transfers: [{ value, properties: { identifier: hexToString(args[0]) } }]
    };
  }
  // getNftTransferMetadata
  if (
    normal.sender === normal.receiver &&
    normal.functionName === 'ESDTNFTTransfer' &&
    args.length >= 4 &&
    Buffer.from(args[3], 'hex').length === 32
  ) {
    const collection = hexToString(args[0]);
    const value = hexToBigInt(args[2]);
    return {
      sender: normal.sender,
      receiver: bech32(args[3]),
      value,
      ...(args.length > 4
        ? { functionName: hexToString(args[4]), functionArgs: args.slice(5) }
        : {}),
      transfers: [
        {
          value,
          properties: { collection, identifier: `${collection}-${args[1]}` }
        }
      ]
    };
  }
  // getMultiTransferMetadata
  if (
    normal.sender === normal.receiver &&
    normal.functionName === 'MultiESDTNFTTransfer' &&
    args.length >= 3 &&
    Buffer.from(args[0], 'hex').length === 32
  ) {
    const count = parseInt(args[1], 16);
    const transfers: Metadata['transfers'] = [];
    let index = 2;
    for (let i = 0; i < count; i++) {
      const identifier = hexToString(args[index++]);
      const nonce = args[index++];
      const value = hexToBigInt(args[index++]);
      transfers.push(
        nonce && parseInt(nonce, 16) > 0
          ? {
              value,
              properties: {
                collection: identifier,
                identifier: `${identifier}-${nonce}`
              }
            }
          : { value, properties: { token: identifier } }
      );
    }
    return {
      sender: normal.sender,
      receiver: bech32(args[0]),
      value: 0n,
      ...(args.length > index
        ? {
            functionName: hexToString(args[index]),
            functionArgs: args.slice(index + 1)
          }
        : {}),
      transfers
    };
  }
  return normal;
};

/** The Snap's own split of a MultiESDTNFTTransfer's data, one piece a transfer. */
const multiPieces = (data: string): { data: string }[] => {
  const pieces: { data: string }[] = [];
  if (!(data.startsWith('MultiESDTNFTTransfer') && data.includes('@')))
    return pieces;
  const [, receiver, count = '', ...rest] = data.split('@');
  if (!receiver) return pieces;
  const transfers = parseInt(count, 16);
  let at = 0;
  for (let i = 0; i < transfers; i++) {
    let piece = rest[at] ?? '';
    piece = `${piece}@${rest[at + 1]}`;
    piece = `${piece}@${rest[at + 2]}`;
    at += 3;
    pieces[i] = { data: piece };
  }
  const broken =
    pieces.length !== transfers ||
    pieces.some((piece) => piece.data.split('@').length !== 3) ||
    pieces.some((piece) => piece.data.startsWith('@'));
  if (broken) return [];
  // The call and its arguments go after the transfers, where no block reads.
  if (rest[at]) pieces[transfers] = { data: rest.slice(at).join('@') };
  return pieces;
};

/** The blocks MetaMask's window draws for one transaction: To, Method, Send, Data. */
const snapBlocks = (transaction: Transaction) => {
  const plain = transaction.toPlainObject();
  const metadata = metadataOf({
    data: plain.data ?? '',
    receiver: plain.receiver,
    sender: plain.sender,
    value: String(plain.value)
  });
  const data = Buffer.from(plain.data ?? '', 'base64').toString();
  const whole = {
    to: metadata.receiver,
    method: metadata.functionName ?? '',
    send: metadata.value.toString(),
    data
  };
  if (!metadata.transfers) return [whole];
  const pieces = multiPieces(data);
  return metadata.transfers.map((transfer, index) => ({
    ...whole,
    send: `${transfer.value} ${transfer.properties.identifier ?? transfer.properties.token}`,
    data: pieces.length > 0 ? (pieces[index]?.data ?? '') : whole.data
  }));
};

// ------------------------------------------------------------ the app's own

const SENDER = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const BENEFICIARY =
  'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const CONTRACT_HEX = Address.newFromBech32(contractAddress).toHex();
const BENEFICIARY_HEX = Address.newFromBech32(BENEFICIARY).toHex();
const FEE = 100_000_000_000_000_000n;

const client = new VestingClient(contractAddress, {} as any, 'D');
const entry = {
  beneficiary: BENEFICIARY,
  total: 1_000_000n,
  schedule: {
    start: 1_800_000_000,
    cliff: 1_800_000_000,
    cliffAmount: 0n,
    end: 1_900_000_000,
    curve: { kind: 'linear' as const }
  }
};

const shownData = (blocks: { data: string }[]) =>
  blocks.map((block) => block.data).join('\n');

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

const SAYS_WHOLE = /MetaMask shows the whole data(?![^.]*\bone key\b)/;
/** For one key: the whole data, the contract in full in it. */
const SAYS_ONE_KEY_IN_FULL =
  /MetaMask shows the whole data of a claim or a cancel with one key[^.]*\. That data names the contract in full/;
/** For several keys and creating a vesting: only shortened, as To; the site's address counts. */
const SAYS_OTHERS_SHORTENED =
  /several keys[^.]*creating a vesting[^.]*not hold the contract\. MetaMask shows it only shortened, as To: there the site's address is the check that counts/;
/** The beneficiaries' guide, where page 2 has room for a few words only. */
const SAYS_ONE_KEY_ONLY =
  /shows the transaction's data, as MetaMask does for one key, shows the contract there in hexadecimal/;
const SAYS_CONTRACT_IN_FULL =
  /For a claim, a cancel and a vesting of a token that pays the EGLD fee the data names the contract in full/;

describe('A7-TXT-01: what MetaMask shows, against what the guides say', () => {
  it('control: a claim of one key shows the whole data, the contract in it', async () => {
    const asked = await client.claim(SENDER, keyCollections.claim, [751]);
    const blocks = snapBlocks(asked);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].data).toBe(Buffer.from(asked.data).toString());
    expect(blocks[0].data).toContain(CONTRACT_HEX);
    expect(blocks[0].method).toBe('claim');
  });

  it('control: a cancel with one key shows the contract in its data too', async () => {
    const asked = await client.cancel(SENDER, keyCollections.cancel, [12]);
    expect(shownData(snapBlocks(asked))).toContain(CONTRACT_HEX);
  });

  it('control: an EGLD vesting has no contract in its data, only as To', async () => {
    const asked = await client.create(
      SENDER,
      'EGLD-000000',
      entry,
      true,
      'team',
      FEE,
      0
    );
    const blocks = snapBlocks(asked);
    expect(shownData(blocks)).not.toContain(CONTRACT_HEX);
    expect(blocks[0].to).toBe(contractAddress);
  });

  it('How it works: a claim of two keys shows the contract in the data, as it says', async () => {
    const text = await guideText();
    const asked = await client.claim(SENDER, keyCollections.claim, [751, 752]);
    // What is signed does name the contract; the question is what is shown.
    expect(Buffer.from(asked.data).toString()).toContain(CONTRACT_HEX);
    expect({
      says: SAYS_CONTRACT_IN_FULL.test(text),
      shown: shownData(snapBlocks(asked)).includes(CONTRACT_HEX)
    }).not.toEqual({ says: true, shown: false });
  });

  it("How it works: a token's vesting that pays the EGLD fee shows the contract in the data, as it says", async () => {
    const text = await guideText();
    const asked = await client.create(
      SENDER,
      'USDC-350c4e',
      entry,
      true,
      'team',
      FEE,
      10
    );
    expect({
      says: SAYS_CONTRACT_IN_FULL.test(text),
      shown: shownData(snapBlocks(asked)).includes(CONTRACT_HEX)
    }).not.toEqual({ says: true, shown: false });
  });

  it("How it works: a token's vesting shows the whole data, the beneficiary in it, as it says", async () => {
    const text = await guideText();
    const asked = await client.create(
      SENDER,
      'USDC-350c4e',
      entry,
      true,
      'team',
      FEE,
      10
    );
    expect(Buffer.from(asked.data).toString()).toContain(BENEFICIARY_HEX);
    expect({
      says: SAYS_WHOLE.test(text),
      shown: shownData(snapBlocks(asked)).includes(BENEFICIARY_HEX)
    }).not.toEqual({ says: true, shown: false });
  });

  it('The guide for beneficiaries: a claim of two keys shows the whole data, as it says', async () => {
    const text = beneficiaryGuide();
    const asked = await client.claim(SENDER, keyCollections.claim, [751, 752]);
    expect({
      says: SAYS_WHOLE.test(text),
      shown: shownData(snapBlocks(asked)).includes(CONTRACT_HEX)
    }).not.toEqual({ says: true, shown: false });
  });

  it('How it works says the contract is in the data in full for one key, as MetaMask shows it', async () => {
    const text = await guideText();
    for (const asked of [
      await client.claim(SENDER, keyCollections.claim, [751]),
      await client.cancel(SENDER, keyCollections.cancel, [12])
    ])
      expect(shownData(snapBlocks(asked))).toContain(CONTRACT_HEX);
    expect(text).toMatch(SAYS_ONE_KEY_IN_FULL);
  });

  it("How it works says that for several keys and every vesting the contract is only To, shortened, and the site's address counts", async () => {
    const text = await guideText();
    const vesting = (fee: bigint, token: string) =>
      client.create(SENDER, token, entry, true, 'team', fee, 10);
    for (const asked of [
      await client.claim(SENDER, keyCollections.claim, [751, 752]),
      await client.cancel(SENDER, keyCollections.cancel, [12, 13]),
      await vesting(FEE, 'USDC-350c4e'),
      await vesting(0n, 'USDC-350c4e'),
      await vesting(FEE, 'EGLD-000000')
    ]) {
      const blocks = snapBlocks(asked);
      expect(shownData(blocks)).not.toContain(CONTRACT_HEX);
      expect(blocks.map((block) => block.to)).toEqual(
        blocks.map(() => contractAddress)
      );
    }
    expect(text).toMatch(SAYS_OTHERS_SHORTENED);
  });

  it('The guide for beneficiaries says MetaMask shows the contract for one key only, as it does', async () => {
    const text = beneficiaryGuide();
    const one = await client.claim(SENDER, keyCollections.claim, [751]);
    const two = await client.claim(SENDER, keyCollections.claim, [751, 752]);
    expect(shownData(snapBlocks(one))).toContain(CONTRACT_HEX);
    expect(shownData(snapBlocks(two))).not.toContain(CONTRACT_HEX);
    expect(text).toMatch(SAYS_ONE_KEY_ONLY);
  });
});
