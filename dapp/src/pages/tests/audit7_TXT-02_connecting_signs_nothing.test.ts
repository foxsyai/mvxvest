/**
 * @jest-environment node
 */
// Seventh audit (MetaMask change), A7-TXT-02: three pages still tell a visitor
// that "Connecting signs nothing".
//
// Since this change every wallet signs a sign-in message when connecting
// (native auth, initConfig.ts): a Ledger asks to confirm an auth token on the
// device, MetaMask opens a "Connect to" window, xPortal and the extension ask
// for a signature. The change corrected How it works and the Connect button
// (metamask_guide.test.tsx: '"signs nothing" is no longer true') and left the
// notice a visitor reads right before pressing Connect on My vestings, Created
// by me and Create vestings. A reader told that nothing is signed, then asked
// to sign, either refuses the real sign-in or learns to sign what a page said
// would not come.
//
// Widened with the fix: the components are read too, and each of the three
// notices must say what the Connect button says connecting signs.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '..', '..');
const PAGES = join(SRC, 'pages');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? entry.name === 'tests'
        ? []
        : sources(join(dir, entry.name))
      : /\.tsx$/.test(entry.name)
        ? [join(dir, entry.name)]
        : []
  );

const pages = readdirSync(PAGES).filter((name) => /\.tsx$/.test(name));
const visible = [...sources(PAGES), ...sources(join(SRC, 'components'))];
const flat = (path: string) => readFileSync(path, 'utf8').replace(/\s+/g, ' ');

/** What the Connect button says connecting signs. */
const MEANING =
  'signs a sign-in message for this site, not a transaction: it cannot move anything';

describe('A7-TXT-02: no page says connecting signs nothing', () => {
  it('control: the pages are read', () => {
    expect(pages).toEqual(
      expect.arrayContaining(['Mine.tsx', 'Created.tsx', 'Create.tsx'])
    );
    expect(visible.some((path) => path.endsWith('ConnectButton.tsx'))).toBe(
      true
    );
  });

  it('control: the Connect button says what connecting signs', () => {
    const button = visible.find((path) => path.endsWith('ConnectButton.tsx'))!;
    expect(flat(button)).toContain(MEANING);
  });

  it('none of them says "Connecting signs nothing"', () => {
    const saying = visible.filter((path) =>
      /Connect(ing)?\s+signs\s+nothing/i.test(readFileSync(path, 'utf8'))
    );
    expect(saying).toEqual([]);
  });

  it.each(['Mine.tsx', 'Created.tsx', 'Create.tsx'])(
    '%s tells a visitor what connecting signs, as the Connect button does',
    (name) => {
      expect(flat(join(PAGES, name))).toContain(MEANING);
    }
  );
});
