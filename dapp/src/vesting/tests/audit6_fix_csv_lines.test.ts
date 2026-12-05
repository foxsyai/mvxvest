// Sixth audit, A6-SGN-02, the fix: the importer reads the lines the box on
// Create shows or refuses the line by its number.
// 1. A first line is a header only when it names columns (no "erd1", two
//    cells at most, no digit in the second, short cells); the result says
//    which line it took, for the page to show.
// 2. A bare carriage return ends a line, as a text box shows it.
// 3. A line with a control or invisible character, a space other than a plain
//    one or more than 200 characters is refused by its number.
// 4. In an amount a space or an underscore only groups thousands.

import { MAX_LINE_LENGTH, parseBeneficiaries } from '../csv';
import { amountProblem, parseAmount } from '../format';

const A = 'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const B = 'erd1knjjk9nvl6tey3k0w0wfq964zpfu3gdm84ex6nqmz7plvq69je5sgkalrf';
const E18 = 10n ** 18n;

const read = (text: string, header = true) =>
  parseBeneficiaries(text, 18, { header });
const lines = (text: string) => read(text).errors.map((error) => error.line);

describe('A6-SGN-02 fix: the header', () => {
  it('a header that names its columns is skipped and reported with its line', () => {
    const r = read(`\n\naddress,amount\n${A},1\n`);
    expect(r.header).toEqual({ line: 3, text: 'address,amount' });
    expect(r.rows.map((row) => row.line)).toEqual([4]);
    expect(r.errors).toEqual([]);
  });

  it('no header is reported when the first line is a vesting', () => {
    expect(read(`${A},1`).header).toBeNull();
  });

  it('"One by one" rows never have a header', () => {
    const r = read('address\tamount', false);
    expect(r.header).toBeNull();
    expect(r.errors.map((error) => error.line)).toEqual([1]);
  });

  it('a first line with "erd1" anywhere, a third cell, a digit in the amount or a long cell is a line, never a header', () => {
    for (const first of [
      `wallet erd1 list,amount`,
      'address,amount,note',
      'address,amount 2027',
      `${A.slice(1)},abc`
    ]) {
      const r = read(`${first}\n${B},1`);
      expect(r.header).toBeNull();
      expect(r.errors.map((error) => error.line)).toEqual([1]);
    }
  });
});

describe('A6-SGN-02 fix: line ends', () => {
  it('a bare carriage return ends a line, like \\n and \\r\\n', () => {
    const r = read(`address,amount\r${A},1\r\n${B},2\n${A},3\r`);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((row) => [row.line, row.amount / E18])).toEqual([
      [2, 1n],
      [3, 2n],
      [4, 3n]
    ]);
  });
});

describe('A6-SGN-02 fix: characters a box shows otherwise or not at all', () => {
  const refused: [string, string, RegExp][] = [
    [' ', 'no-break space', /special space .*U\+00A0/],
    [' ', 'narrow no-break space', /special space .*U\+202F/],
    [' ', 'em space', /special space .*U\+2003/],
    ['　', 'ideographic space', /special space .*U\+3000/],
    [' ', 'line separator', /special space or line break .*U\+2028/],
    [' ', 'paragraph separator', /U\+2029/],
    ['\u000B', 'vertical tab', /control character .*U\+000B/],
    ['\u000C', 'form feed', /control character .*U\+000C/],
    ['\u0085', 'next line', /control character .*U\+0085/],
    ['\u0000', 'null', /control character .*U\+0000/],
    ['​', 'zero width space', /invisible character .*U\+200B/],
    ['͏', 'combining grapheme joiner', /invisible character .*U\+034F/],
    ['ㅤ', 'hangul filler', /invisible character .*U\+3164/],
    ['﻿', 'byte order mark inside', /invisible character .*U\+FEFF/],
    ['‮', 'right to left override', /invisible character .*U\+202E/],
    ['️', 'variation selector', /invisible character .*U\+FE0F/]
  ];
  for (const [char, name, words] of refused) {
    it(`a ${name} is refused by its line, wherever it is`, () => {
      for (const text of [
        `${A},1\n${B},1${char}000`,
        `${A},1\n${char}${B},1`,
        `${A},1\n${B},1${char}`
      ]) {
        const r = read(text);
        expect(r.errors.map((error) => error.line)).toEqual([2]);
        expect(r.errors[0].message).toMatch(words);
        expect(r.rows.map((row) => row.address)).toEqual([A]);
      }
    });
  }

  it('a header line holding one is refused too, never skipped', () => {
    const r = read(`address ,amount\n${A},1`);
    expect(r.header).toBeNull();
    expect(r.errors.map((error) => error.line)).toEqual([1]);
  });

  it(`a line of more than ${MAX_LINE_LENGTH} characters is refused`, () => {
    const long = `${A},1${' '.repeat(MAX_LINE_LENGTH)},`;
    expect(lines(`${long}\n${B},1`)).toEqual([1]);
    expect(read(`${long}\n${B},1`).errors[0].message).toMatch(
      /longer than 200 characters/
    );
  });

  it('spaces before or after what a line holds do not count, nor a line of spaces', () => {
    const r = read(
      `${' '.repeat(300)}${A},1${' '.repeat(300)}\n${' '.repeat(3000)}\n${B},2`
    );
    expect(r.errors).toEqual([]);
    expect(r.rows.map((row) => row.line)).toEqual([1, 3]);
  });
});

describe('A6-SGN-02 fix: spaces in an amount only group thousands', () => {
  it('one space, no-break space or underscore between groups of three is fine', () => {
    expect(parseAmount('1 000 000.5', 18)).toBe(1_000_000n * E18 + E18 / 2n);
    expect(parseAmount('1_000_000', 0)).toBe(1_000_000n);
    expect(parseAmount('12 345.', 0)).toBe(12_345n);
  });

  it('anything else is refused, with words', () => {
    for (const text of [
      '10 00',
      '1  000',
      '1 0000',
      '1000 000',
      '0.000 001',
      '1 000_000',
      '1 000,000.5',
      '1 000 000',
      '1_0',
      '1\t000'
    ]) {
      expect(parseAmount(text, 18)).toBeNull();
      expect(amountProblem(text, 18)).not.toBeNull();
    }
    expect(amountProblem('10 00', 18)).toMatch(/only group thousands/);
  });

  it('a "One by one" row uses the same rule', () => {
    const r = read(`${A}\t10 00\n${B}\t1 000`, false);
    expect(r.errors.map((error) => error.line)).toEqual([1]);
    expect(r.rows.map((row) => row.amount)).toEqual([1000n * E18]);
  });
});
