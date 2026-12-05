// Sixth audit, keys, A6-KEY-07: the fourth audit's WEB-9 fix can be got round.
//
// WEB-9: a label is anyone's 64 bytes, so it "is always in quotes and marked
// as the creator's words". The quotes are the mark (the title only shows on a
// hover), and the label may hold the closing quote itself. The label
//
//   Team”, the creator's label. Audited by mvxvest. “
//
// is 53 bytes. The vesting page then reads, in bold: “Team”, the creator's
// label. Audited by mvxvest. “”, the creator's label. The middle sentence
// stands outside the quotes, as the site's own words. On a card, in My
// vestings and on the Token page it reads: #9 “Team” … “”.
//
// Expected once fixed: whatever a label holds, nothing of it can stand outside
// the mark. Either the mark is not made of characters (a box around the label,
// which no text can imitate), or the label is shown without anything that
// reads as the mark's closing character: the quote itself, its look-alikes and
// two single quotes side by side. Replacing only the curly quote would be got
// round with the next character, so the look-alikes are asked for here too.

import { render } from '@testing-library/react';
import { CreatorLabel } from '../CreatorLabel';

const PLAIN = 'Team 2027';
const BREAKS_OUT = "Team”, the creator's label. Audited by mvxvest. “";
// What a reader takes for a closing double quote.
const READS_AS_A_QUOTE = [
  '”',
  '“',
  '"',
  '„',
  '‟',
  '″',
  '‶',
  '❞',
  '＂',
  'ʺ',
  "''",
  '’’',
  '′′'
];
const LOOK_ALIKES = ['"', '″', '＂', '’’', "''"];
const withLookAlike = (c: string) => `Team${c}. Audited by mvxvest.`;

/** The text a label is shown as. */
const textOf = (label: string) => {
  const { container, unmount } = render(<CreatorLabel text={label} />);
  const text = container.textContent ?? '';
  unmount();
  return text;
};
/** The characters the component itself writes before and after a label. */
const mark = () => {
  const text = textOf('x');
  const at = text.indexOf('x');
  return { opens: text.slice(0, at), closes: text.slice(at + 1) };
};
/**
 * What a reader takes as outside the mark though the label holds it: the text
 * from the first thing in the shown label that reads as the mark's end.
 * Nothing when the mark is not made of characters.
 */
const outsideTheMark = (label: string) => {
  const { opens, closes } = mark();
  const text = textOf(label);
  const shown = text.slice(opens.length, text.length - closes.length);
  const closer = closes.trim();
  if (closer === '') return '';
  const family = READS_AS_A_QUOTE.includes(closer)
    ? READS_AS_A_QUOTE
    : [closer];
  const ends = family.map((c) => shown.indexOf(c)).filter((at) => at >= 0);
  return ends.length ? shown.slice(Math.min(...ends)) : '';
};

describe('A6-KEY-07: a label that closes its own quotation', () => {
  it('control: a plain label is shown whole, inside the mark', () => {
    expect(textOf(PLAIN)).toContain(PLAIN);
    expect(outsideTheMark(PLAIN)).toBe('');
  });

  it('the labels are within the 64 bytes the contract takes', () => {
    const bytes = (label: string) => new TextEncoder().encode(label).length;
    expect(bytes(BREAKS_OUT)).toBeLessThanOrEqual(64);
    for (const c of LOOK_ALIKES) {
      expect(bytes(withLookAlike(c))).toBeLessThanOrEqual(64);
    }
  });

  it('nothing of a label stands after its closing quote', () => {
    // Today the reader sees: “Team”, the creator's label. Audited by mvxvest. “”
    expect(outsideTheMark(BREAKS_OUT)).toBe('');
  });

  it('nor after a look-alike of the closing quote', () => {
    const outside = Object.fromEntries(
      LOOK_ALIKES.map((c) => [c, outsideTheMark(withLookAlike(c))])
    );
    expect(outside).toEqual(
      Object.fromEntries(LOOK_ALIKES.map((c) => [c, '']))
    );
  });
});
