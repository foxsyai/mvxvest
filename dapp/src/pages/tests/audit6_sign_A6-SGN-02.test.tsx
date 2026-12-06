// Audit 6, sign, A6-SGN-02, on the page. Create shows a pasted text or a
// loaded CSV file in a text box (for a file it says "loaded: check the lines
// below") and gives the number of vestings and their sum under it. What the
// box shows and what the page counts must be the same lines, or the page must
// name the line it cannot read.
//
// A text box shows a bare carriage return as a line break; its value reads
// back with \n (the HTML rule, in browsers and in jsdom). The importer gets
// the file's own text, where the carriage return is no line end. A long run
// of ordinary spaces wraps in the box: what follows it starts the next row,
// in a pasted text too (jsdom lays nothing out; headless Chromium on the built
// site shows "address,amount", 2000 spaces, a line to A, 2000 spaces, a line
// to B as three rows that look like three lines). See
// vesting/tests/audit6_sign_A6-SGN-02.test.ts for the importer alone.
//
// The controls pass today. The others fail today and pass once the page reads
// the lines the box shows, or refuses the text.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Create } from '../Create';

const A = 'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const B = 'erd1knjjk9nvl6tey3k0w0wfq964zpfu3gdm84ex6nqmz7plvq69je5sgkalrf';
const C = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';

jest.mock('lib', () => ({
  useGetAccount: () => ({
    address: 'erd16pe79ay2m6g7ap9vpshvvqaqc3ayplwuqw0rkwj2gqvv0egn0wjsyzvjwd'
  }),
  useGetIsLoggedIn: () => true
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/send', () => ({ prepare: jest.fn(), send: jest.fn() }));
jest.mock('chain/reads', () => ({
  balancesOf: async () => [
    {
      identifier: 'TFOX-d61b09',
      ticker: 'TFOX',
      name: 'TFOX',
      decimals: 18,
      balance: 10n ** 30n
    }
  ],
  createdIdsOf: async () => [],
  outcomeOf: async () => ({ status: 'pending' })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 0n,
    tokenFee: async () => 0,
    creationPaused: async () => false,
    limits: async () => ({
      maxBatch: 50,
      maxBatchCancelable: 33,
      maxTranches: 120,
      maxLabelLen: 64,
      maxHorizon: 30 * 365 * 86_400,
      maxPage: 100
    })
  }
}));

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
};

/** Opens Create with a token chosen and the CSV box in view. */
const open = async () => {
  render(
    <MemoryRouter>
      <Create />
    </MemoryRouter>
  );
  await flush();
  fireEvent.change(screen.getByDisplayValue('Choose a token'), {
    target: { value: 'TFOX-d61b09' }
  });
  fireEvent.click(screen.getByText('From a CSV'));
  await flush();
  return screen.getByPlaceholderText(/address,amount/) as HTMLTextAreaElement;
};

/** What the page shows once the box holds a text. */
const seenIn = (box: HTMLTextAreaElement) => {
  // The page's words, without the text of the box itself.
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('textarea').forEach((node) => node.remove());
  const page = (copy.textContent ?? '').replace(/\s+/g, ' ');
  const counted = /(\d+) vestings?, ([\d,.]+)\s*TFOX in total/.exec(page);
  return {
    loaded: /team\.csv loaded: check the lines below/.test(page),
    // The lines of the box, as a browser shows them.
    shown: box.value.split('\n').filter((line) => line.trim()),
    vestings: counted ? Number(counted[1]) : 0,
    total: counted ? counted[2] : '',
    refused: /Fix these lines first/.test(page)
  };
};

/** Loads `content` as a chosen file and returns what the page then shows. */
const load = async (content: string) => {
  const box = await open();
  const input = document.querySelector('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [{ name: 'team.csv', text: async () => content }] }
  });
  await flush();
  return seenIn(box);
};

/** Pastes `text` into the box and returns what the page then shows. */
const paste = async (text: string) => {
  const box = await open();
  fireEvent.change(box, { target: { value: text } });
  await flush();
  return seenIn(box);
};

/** A run of ordinary spaces longer than any box is wide. */
const GAP = ' '.repeat(2000);

const isVestingLine = (line: string) => /^erd1[a-z0-9]{58},[\d.]+$/.test(line);

describe('A6-SGN-02 the box and the count on Create', () => {
  it('control (passes today): with \\n line ends the page counts the lines the box shows', async () => {
    const seen = await load(`address,amount\n${A},1000\n${B},2500\n${C},10\n`);
    expect(seen.loaded).toBe(true);
    expect(seen.shown.filter(isVestingLine)).toHaveLength(3);
    expect(seen.refused).toBe(false);
    expect(seen.vestings).toBe(3);
    expect(seen.total).toBe('3,510');
  });

  it('control (passes today): a pasted text with \\n line ends is counted line by line', async () => {
    const seen = await paste(`address,amount\n${A},1000\n${B},2500\n${C},10`);
    expect(seen.refused).toBe(false);
    expect(seen.vestings).toBe(3);
    expect(seen.total).toBe('3,510');
  });

  it('pasted rows that wrap under a header after ordinary spaces are counted or refused, not skipped with it', async () => {
    // A browser shows four rows: the header and a line each to A, B and C.
    const seen = await paste(
      `address,amount${GAP}${A},1000${GAP}${B},2500\n${C},10`
    );
    // Today: "1 vesting, 10 TFOX in total" and no notice.
    expect(seen.refused || seen.vestings === 3).toBe(true);
  });

  it('a pasted amount whose last digits wrap onto the next row after ordinary spaces is not counted whole', async () => {
    // A browser shows "A,10", then "00" on a row of its own, then B's line.
    const seen = await paste(`${A},10${GAP}00\n${B},1`);
    // Today: "2 vestings, 1,001 TFOX in total" and no notice.
    expect(seen.refused || seen.total === '11').toBe(true);
  });

  it('lines the box shows under a header are counted or refused, not skipped with it', async () => {
    const seen = await load(`address,amount\r${A},1000\r${B},2500\n${C},10\n`);
    expect(seen.loaded).toBe(true);
    // The box shows the header and three vesting lines.
    expect(seen.shown).toEqual([
      'address,amount',
      `${A},1000`,
      `${B},2500`,
      `${C},10`
    ]);
    // Today: "1 vesting, 10 TFOX in total" and no notice.
    expect(seen.refused || seen.vestings === 3).toBe(true);
  });

  it('an amount the box shows as 10 is not counted as 1000', async () => {
    const seen = await load(`${A},10\r00\n${B},1\n`);
    expect(seen.shown).toEqual([`${A},10`, '00', `${B},1`]);
    // Today: "2 vestings, 1,001 TFOX in total" and no notice.
    expect(seen.refused || seen.total === '11').toBe(true);
  });

  it('a first line with hidden characters is counted or refused, not skipped as a header', async () => {
    const seen = await load(`\u200B${A},1000\u200B\n${B},1\n`);
    // Nothing of the two characters shows; the box holds two vesting lines.
    expect(seen.shown.map((line) => line.replace(/\u200B/g, ''))).toEqual([
      `${A},1000`,
      `${B},1`
    ]);
    // Today: "1 vesting, 1 TFOX in total" and no notice.
    expect(seen.refused || seen.vestings === 2).toBe(true);
  });
});
