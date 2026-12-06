// Beneficiaries from a CSV: one line per vesting, an address and an amount.
// Every line is checked before anything is built, and every problem is reported
// with its line number: a wrong address in a vesting is money sent to nobody.

import { Address } from '@multiversx/sdk-core';
import { amountProblem, parseAmount } from './format';

export interface Beneficiary {
  /** 1-based line in the file, for messages. */
  line: number;
  address: string;
  amount: bigint;
}

export interface CsvResult {
  rows: Beneficiary[];
  errors: { line: number; message: string }[];
  /** Addresses that appear more than once: allowed, but worth a look. */
  repeated: string[];
  /** The line read as a header and skipped, for the page to say so. */
  header: { line: number; text: string } | null;
}

/** Most lines one file may hold. */
export const MAX_CSV_LINES = 5_000;

/**
 * Longest line read. A vesting line is an address (62 characters), an amount
 * and a separator. A longer line wraps in the box on Create: what follows
 * the wrap looks like a line of its own (sixth audit, A6-SGN-02).
 */
export const MAX_LINE_LENGTH = 200;

const isAddress = (value: string) =>
  /^erd1[02-9ac-hj-np-z]{58}$/.test(value) && Address.isValid(value);

const codePoint = (char: string) =>
  `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/** A character a text box shows differently or not at all (see lineProblem). */
const UNREADABLE = /(?![\t ])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u;

/**
 * Why a line cannot be read as it shows; null when it can. The box on Create
 * must show the lines the importer reads (sixth audit, A6-SGN-02), so a line
 * is refused by its number when it holds what a text box shows differently
 * or not at all: a control character (tab aside, the separator); an
 * invisible or format character (U+200B, U+00AD, U+034F, U+202E and their
 * kind); any space other than a plain one (a no-break space, U+2028); more
 * than MAX_LINE_LENGTH characters between its first and last mark.
 */
const lineProblem = (line: string): string | null => {
  const found = UNREADABLE.exec(line)?.[0];
  if (found !== undefined) {
    const name = codePoint(found);
    if (/\p{Cc}/u.test(found))
      return `A control character (${name}) is in this line: retype it.`;
    if (/\p{Z}/u.test(found))
      return `A special space or line break (${name}) is in this line: use plain spaces.`;
    return `An invisible character (${name}) is in this line: retype it.`;
  }
  if (line.replace(/^[ \t]+|[ \t]+$/g, '').length > MAX_LINE_LENGTH)
    return `The line is longer than ${MAX_LINE_LENGTH} characters (spaces count too).`;
  return null;
};

/** Nothing on it but plain spaces and tabs. */
const isBlank = (line: string) => /^[ \t]*$/.test(line);

const splitLine = (line: string): { cells: string[]; separator: string } => {
  // Tab or semicolon when the file uses one; otherwise a comma, which then
  // cannot also be a thousands separator unless the amount is quoted.
  const separator = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (char === separator && !quoted) {
      cells.push(cell);
      cell = '';
    } else cell += char;
  }
  cells.push(cell);
  return { cells: cells.map((value) => value.trim()), separator };
};

/**
 * A first line that names its columns rather than holding a vesting: no
 * "erd1" anywhere, at most two cells, no digit in the second, no cell longer
 * than a column name (a mistyped address is longer).
 * Its characters were checked like every line's. The page says which line
 * it took for a header (sixth audit, A6-SGN-02).
 */
const isHeader = (line: string) => {
  if (lineProblem(line) !== null || /erd1/i.test(line)) return false;
  const { cells } = splitLine(line);
  return (
    !cells.slice(2).some((cell) => cell !== '') &&
    !/\d/.test(cells[1] ?? '') &&
    cells.every((cell) => cell.length <= 40)
  );
};

/**
 * Parses "address,amount" lines; blank lines are skipped, and so is a header
 * when the file has one (`header`: see isHeader). A line ends at \n, \r\n
 * or a bare \r, as a text box shows it. Rows typed one by one pass
 * `header: false`: their first line is always a vesting, so a typo in it is
 * an error, never skipped.
 */
export const parseBeneficiaries = (
  text: string,
  decimals: number,
  { header = true }: { header?: boolean } = {}
): CsvResult => {
  const rows: Beneficiary[] = [];
  const errors: CsvResult['errors'] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const firstIndex = lines.findIndex((line) => !isBlank(line));
  const filled = lines.filter((line) => !isBlank(line)).length;
  // Only the first line with anything on it can be a header.
  const headed = header && firstIndex >= 0 && isHeader(lines[firstIndex]);
  // A header line does not count toward the limit.
  if (filled - (headed ? 1 : 0) > MAX_CSV_LINES) {
    return {
      rows,
      errors: [
        {
          line: 0,
          message: `At most ${MAX_CSV_LINES} beneficiaries per file.`
        }
      ],
      repeated: [],
      header: null
    };
  }
  lines.forEach((raw, index) => {
    const line = index + 1;
    if (isBlank(raw)) return;
    if (headed && index === firstIndex) return;
    const problem = lineProblem(raw);
    if (problem) {
      errors.push({ line, message: problem });
      return;
    }
    const { cells } = splitLine(raw);
    const [address = '', amountText = '', ...rest] = cells;
    if (rest.some((cell) => cell !== '')) {
      errors.push({
        line,
        message: 'Expected two columns: address and amount.'
      });
      return;
    }
    if (!isAddress(address.toLowerCase())) {
      errors.push({
        line,
        message: address
          ? `Not a valid MultiversX address: ${address}`
          : 'The address is missing.'
      });
      return;
    }
    const amount = parseAmount(amountText, decimals);
    if (amount === null) {
      errors.push({
        line,
        message: amountText
          ? `Not a valid amount: ${amountText} (${amountProblem(amountText, decimals)})`
          : 'The amount is missing.'
      });
      return;
    }
    if (amount === 0n) {
      errors.push({ line, message: 'The amount must be more than zero.' });
      return;
    }
    rows.push({ line, address: address.toLowerCase(), amount });
  });
  const seen = new Map<string, number>();
  for (const row of rows)
    seen.set(row.address, (seen.get(row.address) ?? 0) + 1);
  const repeated = [...seen]
    .filter(([, count]) => count > 1)
    .map(([address]) => address);
  return {
    rows,
    errors,
    repeated,
    header: headed
      ? { line: firstIndex + 1, text: lines[firstIndex].trim() }
      : null
  };
};

/**
 * One CSV cell. Text a spreadsheet would run as a formula (= + - @, or a tab or
 * carriage return before one) gets a leading apostrophe: labels are anyone's
 * bytes on chain. Plain numbers, negative ones included, are left alone. A
 * cell holding a separator of any dialect (comma, semicolon, tab) or a line
 * break is quoted, so no spreadsheet splits it into a new cell.
 */
const csvCell = (cell: string | number) => {
  let text = String(cell);
  if (typeof cell !== 'number') {
    if (/^[\s"]*[=+\-@]|^[\t\r]/.test(text)) text = `'${text}`;
    // A semicolon-locale spreadsheet does not split on commas, so quotes do
    // not hold there: it starts a new cell at every semicolon or tab, and a
    // new row at every line break, and a formula could start right after
    // any of them.
    // (Spaces or quotes between the separator and the formula do not stop
    // a spreadsheet from reading one.)
    text = text.replace(/([;\t\n\r])(?=[\s"]*[=+\-@])/g, "$1'");
  }
  return /[",;\t\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Back to CSV, for an export: address, amount in token units as text. */
export const toCsv = (header: string[], lines: (string | number)[][]) =>
  [header, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\n') +
  '\n';

/** Hands `text` to the reader as a file download. */
export const downloadFile = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};
