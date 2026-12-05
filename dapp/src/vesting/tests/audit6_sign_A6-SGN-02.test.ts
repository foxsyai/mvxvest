// Audit 6, sign, A6-SGN-02. Text whose lines, as the box on Create shows them,
// are not the vestings the importer builds.
//
// Create puts a pasted text or a loaded file (file.text(), as it is) in a text
// box; for a file it says "loaded: check the lines below". Under the box it
// gives the number of vestings and their sum, and the review gives the same
// two figures. The lines in the box are the only place where the reader sees
// who gets what.
//
// Three ways the box and the importer disagree:
//
// 1. A long run of ordinary spaces. The box wraps there: what follows the run
//    starts the next row and the spaces take no room on it (headless Chromium
//    on the built site: "address,amount", 2000 spaces, a line to A, 2000
//    spaces, a line to B show as three rows that look like three lines). To
//    the importer it is one line.
//    (a) Rows that show under a header are part of the header's line and are
//        skipped with it, without a word.
//    (b) Digits that show on a row of their own are read into the amount of
//        the row above: white space inside an amount is dropped, however much
//        of it.
// 2. A bare carriage return, the line end of old Mac files, in a loaded file.
//    The box shows it as a line break ("AAAA\rBBBB" set by script shows 2
//    lines and reads back "AAAA\nBBBB"); the importer splits on \n and \r\n
//    only. The same (a) and (b), and with a run of them the digits show any
//    number of lines further down. A run of no-break spaces does that in a
//    paste.
// 3. A character that shows nothing (U+200B and its kind add 0 pixels to the
//    line in Chromium). On the first line, one before the address and one
//    after the amount make that line a "header": skipped, without a word.
//
// The fifth audit's rule (audit5_dapp_csv_crafted.test.ts): each line must
// become exactly the vesting it says, or an error naming that line; never a
// silently different amount, never a dropped line. Its tests cover \n and
// \r\n and a hidden character on a line that is not skipped. These get round
// it. With them a text can drop the beneficiaries the reader checks in the
// box and still give the count and the sum the reader expects, by adding
// lines far below them.
//
// The controls pass today. The others fail today and pass once every line the
// box shows becomes the vesting it says or an error.

import { parseBeneficiaries } from '../csv';

const A = 'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const B = 'erd1knjjk9nvl6tey3k0w0wfq964zpfu3gdm84ex6nqmz7plvq69je5sgkalrf';
const C = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const D = 'erd16pe79ay2m6g7ap9vpshvvqaqc3ayplwuqw0rkwj2gqvv0egn0wjsyzvjwd';
const E18 = 10n ** 18n;

const read = (text: string) => parseBeneficiaries(text, 18);
const vestings = (text: string) =>
  read(text).rows.map((row) => [row.address, row.amount / E18]);

/** The lines a browser's text box shows for `text`. */
const shownLines = (text: string) =>
  text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

/** Characters that take no room on the line (0 px in Chromium). */
const HIDDEN = ['\u200B', '\u200C', '\u200D', '\u2060', '\u00AD', '\u034F'];

/** A run of ordinary spaces longer than any box is wide. */
const GAP = ' '.repeat(2000);

describe('A6-SGN-02 controls (pass today)', () => {
  it('with \\n or \\r\\n line ends every line under the header is a vesting', () => {
    for (const end of ['\n', '\r\n']) {
      const text = ['address,amount', `${A},1000`, `${B},2500`, `${C},10`].join(
        end
      );
      expect(read(text).errors).toEqual([]);
      expect(vestings(text)).toEqual([
        [A, 1000n],
        [B, 2500n],
        [C, 10n]
      ]);
    }
  });

  it('a hidden character in the address of a line with a plain amount is an error for that line', () => {
    for (const hidden of HIDDEN) {
      const r = read(`${hidden}${A},1000\n${B},1`);
      expect(r.errors.map((error) => error.line)).toEqual([1]);
      expect(r.rows.map((row) => row.address)).toEqual([B]);
    }
  });

  it('a space or an underscore inside an amount on one line is still a group', () => {
    expect(vestings(`${A},1 000\n${B},1_000`)).toEqual([
      [A, 1000n],
      [B, 1000n]
    ]);
  });
});

describe('A6-SGN-02 a long run of ordinary spaces wraps in the box and is one line to the importer', () => {
  it('rows shown under a header are vestings or errors, not skipped with it', () => {
    // The box shows four rows: the header and a line each to A, B and C.
    const r = read(`address,amount${GAP}${A},1000${GAP}${B},2500\n${C},10`);
    // Today: no error, and one vesting (C). A and B are gone without a word.
    expect(r.errors.length > 0 || r.rows.length === 3).toBe(true);
  });

  it('digits shown on the next row are not read into the amount of the row above', () => {
    // The box shows "A,10", then "00" on a row of its own, then B's line.
    const r = read(`${A},10${GAP}00\n${B},1`);
    const toA = r.rows.find((row) => row.address === A)?.amount;
    // Today: no error, and A gets 1000 where its row shows 10.
    expect(r.errors.length > 0 || toA === 10n * E18).toBe(true);
    expect(toA).not.toBe(1000n * E18);
  });

  it('the rows the reader checks are dropped, the count and the sum still match', () => {
    // What the box shows first: A 1000 and B 2500 under a header. Far below,
    // out of the rows the box shows: a line each to two other addresses.
    const r = read(
      `address,amount${GAP}${A},1000${GAP}${B},2500\n` +
        '\n'.repeat(300) +
        `${C},1000\n${D},2500\n`
    );
    const to = r.rows.map((row) => row.address);
    // Today: no error, no repeated address, 2 vestings, 3500 in total: to C
    // and D. A and B are gone without a word.
    expect(r.errors.length > 0 || (to.includes(A) && to.includes(B))).toBe(
      true
    );
  });
});

describe('A6-SGN-02 a bare carriage return shows as a line break and is none to the importer', () => {
  it('lines shown under a header are vestings or errors, not skipped with it', () => {
    const text = `address,amount\r${A},1000\r${B},2500\n${C},10`;
    // The box shows four lines: the header and three vestings.
    expect(shownLines(text)).toEqual([
      'address,amount',
      `${A},1000`,
      `${B},2500`,
      `${C},10`
    ]);
    const r = read(text);
    // Today: no error, and one vesting (C). A and B are gone without a word.
    expect(r.errors.length > 0 || r.rows.length === 3).toBe(true);
  });

  it('a whole file with old Mac line ends is read or refused, not taken for one header', () => {
    const text = ['address,amount', `${A},1000`, `${B},2500`].join('\r');
    expect(shownLines(text)).toHaveLength(3);
    const r = read(text);
    // Today: no error and no vesting at all.
    expect(r.errors.length > 0 || r.rows.length === 2).toBe(true);
  });

  it('digits shown on a line of their own are not read into the amount of the line above', () => {
    const text = `${A},10\r00\n${B},1`;
    expect(shownLines(text)).toEqual([`${A},10`, '00', `${B},1`]);
    const r = read(text);
    const toA = r.rows.find((row) => row.address === A)?.amount;
    // Today: no error, and A gets 1000 where its line shows 10.
    expect(r.errors.length > 0 || toA === 10n * E18).toBe(true);
    expect(toA).not.toBe(1000n * E18);
  });

  it('the same with the digits three hundred lines further down', () => {
    const text = `${A},10${'\r'.repeat(300)}000\n${B},1`;
    const shown = shownLines(text);
    expect(shown[0]).toBe(`${A},10`);
    expect(shown[300]).toBe('000');
    const r = read(text);
    const toA = r.rows.find((row) => row.address === A)?.amount;
    // Today: no error, and A gets 10,000 where its line shows 10.
    expect(r.errors.length > 0 || toA === 10n * E18).toBe(true);
    expect(toA).not.toBe(10_000n * E18);
  });

  it('nor after a long run of no-break spaces, which a paste keeps too', () => {
    // Headless Chromium, in a box 700 pixels wide: the line shows "A,1", then
    // 35 empty lines, then "000". No carriage return is needed for this one.
    const text = `${A},1${'\u00A0'.repeat(3000)}000\n${B},1`;
    const r = read(text);
    const toA = r.rows.find((row) => row.address === A)?.amount;
    // Today: no error, and A gets 1000 where its line shows 1.
    expect(r.errors.length > 0 || toA === 1n * E18).toBe(true);
    expect(toA).not.toBe(1000n * E18);
  });
});

describe('A6-SGN-02 a first line with hidden characters is a vesting or an error, never a header', () => {
  for (const hidden of HIDDEN) {
    const name = `U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
    it(`${name} before the address and after the amount`, () => {
      const r = read(`${hidden}${A},1000${hidden}\n${B},1`);
      const first =
        r.errors.some((error) => error.line === 1) ||
        r.rows.some(
          (row) =>
            row.line === 1 && row.address === A && row.amount === 1000n * E18
        );
      // Today: no error, and one vesting (B). The first line is gone.
      expect(first).toBe(true);
    });
  }

  it('the two together: the lines the reader checks are dropped, the count and the sum still match', () => {
    // What the box shows first: A 1000 and B 2500, the two the reader expects
    // (2 vestings, 3500 in total). Far below, out of the box's nine lines: one
    // line each to two other addresses.
    const text =
      `address,amount\r${A},1000\r${B},2500\n` +
      '\n'.repeat(300) +
      `${C},1000\n${D},2500\n`;
    expect(shownLines(text).slice(0, 3)).toEqual([
      'address,amount',
      `${A},1000`,
      `${B},2500`
    ]);
    const r = read(text);
    const to = r.rows.map((row) => row.address);
    // Today: no error, no repeated address, 2 vestings, 3500 in total: to C
    // and D. A and B are gone without a word.
    expect(r.errors.length > 0 || (to.includes(A) && to.includes(B))).toBe(
      true
    );
  });
});
