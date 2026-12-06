/**
 * @jest-environment node
 */
// sdk-dapp appends the Snap's page to the body as a bare
// <iframe id="mx-iframe-wallet">: no size, no style. Unstyled it is a visible
// 300 by 150 box at the foot of every page while MetaMask is in use, and it
// takes clicks: whoever controls the Snap's origin or a path to it gets a box
// inside mvxvest to draw in (mvxsafe's audit of 6 Nov 2026, SNP-03). The site
// hides it but keeps it laid out, so it still loads: not display: none.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../styles/style.css'), 'utf8');

const rule = () => {
  const found = css.match(/#mx-iframe-wallet\s*\{([^}]*)\}/);
  if (!found) throw new Error('style.css has no rule for #mx-iframe-wallet');
  return found[1].replace(/\s+/g, ' ');
};

describe("The Snap's frame", () => {
  it('takes no room, shows nothing and takes no click', () => {
    const body = rule();
    expect(body).toMatch(/position:\s*fixed/);
    expect(body).toMatch(/width:\s*0/);
    expect(body).toMatch(/height:\s*0/);
    expect(body).toMatch(/border:\s*0/);
    expect(body).toMatch(/opacity:\s*0/);
    expect(body).toMatch(/pointer-events:\s*none/);
  });

  it('still loads: it is not taken out of the page', () => {
    expect(rule()).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });
});
