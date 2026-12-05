// Sixth audit, WEB (A6-WEB-05): a label that cannot be broken makes its line
// wider than a phone's screen and takes the site's own marks with it.
//
// A label is anyone's 64 bytes. Written without a space (or with one very long
// word) it has no place where a browser may break it, and nothing on the
// label tells the browser it may break it anywhere. In the built site, at a
// phone's width (390 and 430 px; devnet build, the label rewritten in the
// view's answer):
//
//  - the vesting page becomes 703 px wide. The line under the title reads
//    "…”, the creator's label. 100 TFOX of TFO" and stops at the edge of the
//    screen: the rest of the token's identifier and the "unverified" mark
//    (red team RT2: a look-alike token) are off the screen, to the right;
//  - on the address page and My vestings every card becomes 780 px wide:
//    "Claimed" and "Next release" are off the screen.
//
// The same page with `overflow-wrap: anywhere` on the label is as wide as the
// screen again, mark included; `word-break: break-all` does it too.
// `overflow-wrap: break-word` (Tailwind's break-words) does not: it leaves the
// width the line asks for unchanged.
//
// jsdom lays nothing out, so this test pins the rule itself: the label's
// element must carry one of the two rules that were measured to work.
//
// Expected once fixed: CreatorLabel's element has Tailwind's `wrap-anywhere`
// (or `[overflow-wrap:anywhere]`, or `break-all`).

import { render } from '@testing-library/react';
import { CreatorLabel } from '../CreatorLabel';

/** The rules measured to keep the page as wide as the screen. */
const BREAKS_ANYWHERE =
  /(^|\s)(wrap-anywhere|\[overflow-wrap:anywhere\]|break-all|\[word-break:break-all\])(\s|$)/;

/** The label's elements, from its text up to the element marked as the creator's. */
const elementsOf = (container: HTMLElement) => {
  const marked = container.querySelector('[title*="creator" i]');
  const inner = container.querySelector('bdi');
  return [marked, inner].filter(
    (element): element is HTMLElement => element instanceof HTMLElement
  );
};

const breaksAnywhere = (element: HTMLElement) =>
  BREAKS_ANYWHERE.test(element.className) ||
  element.style.overflowWrap === 'anywhere' ||
  element.style.wordBreak === 'break-all';

describe('audit 6, WEB: a label that cannot be broken', () => {
  // The control: the label is there, whole, marked as the creator's.
  it('shows the label, marked as the creator’s', () => {
    const { container } = render(<CreatorLabel text={'W'.repeat(64)} />);
    const [marked] = elementsOf(container);
    expect(marked?.textContent).toBe(`“${'W'.repeat(64)}”`);
    expect(marked?.getAttribute('title')).toMatch(/creator/i);
  });

  it('may be broken anywhere, so it never widens its line', () => {
    const { container } = render(<CreatorLabel text={'W'.repeat(64)} />);
    const elements = elementsOf(container);
    expect(elements.length).toBeGreaterThan(0);
    // Today: no class and no style at all on either element.
    expect(elements.some(breaksAnywhere)).toBe(true);
  });
});
