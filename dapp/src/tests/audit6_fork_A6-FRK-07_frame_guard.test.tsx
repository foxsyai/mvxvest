// Sixth audit, fork (A6-FRK-07): the build carries none of its own protections.
//
// The refusal to be framed (X-Frame-Options, frame-ancestors) exists only in
// scripts/server/nginx-mvxvest.io.conf. Served by anything else, any site can
// show the app inside a frame of its own and dress it up to steer clicks. A
// policy in the page cannot refuse framing, so the entry script has to.
//
// Expected once fixed: inside another page's frame, src/index.tsx starts
// nothing of the app and shows only a short notice with a link to the site's
// own address. The frames the site opens itself (WalletConnect's) are other
// documents that never run this script; the policy is
// audit6_fork_A6-FRK-07_policy.test.ts.

import { screen } from '@testing-library/react';

const mockInitApp = jest.fn(() => Promise.resolve());
const mockRender = jest.fn();

jest.mock('lib', () => ({
  initApp: () => mockInitApp()
}));
// What the entry script hands to React, recorded instead of rendered.
jest.mock('react-dom/client', () => ({
  createRoot: (root: HTMLElement) => ({
    render: (node: unknown) => mockRender(root, node)
  })
}));
jest.mock('../App', () => ({ App: () => null }));
jest.mock('../initConfig', () => ({ config: {} }));

const ownTop = Object.getOwnPropertyDescriptor(window, 'top')!;

/** What window.top answers inside the page, as in a frame of another page. */
const setTop = (get: () => unknown) =>
  Object.defineProperty(window, 'top', { configurable: true, get });

/** Loads the entry script as the browser does, on the page's own markup. */
const start = async () => {
  document.body.innerHTML = '<div id="root"></div>';
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../index');
  });
  // Whatever the script started after initApp has run by now.
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  Object.defineProperty(window, 'top', ownTop);
  document.body.innerHTML = '';
  mockInitApp.mockClear();
  mockRender.mockClear();
});

describe('inside another page’s frame', () => {
  const expectOnlyTheNotice = () => {
    expect(mockInitApp).not.toHaveBeenCalled();
    expect(mockRender).not.toHaveBeenCalled();
    const link = screen.getByRole('link');
    // jsdom's page is http://localhost/guide: the link names its origin.
    expect(link.getAttribute('href')).toBe('http://localhost/');
    expect(link.textContent).toBe('http://localhost');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(document.getElementById('root')!.textContent).toMatch(
      /inside another site/
    );
  };

  beforeEach(() => window.history.replaceState(null, '', '/guide'));
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('starts nothing of the app and shows only a notice with the real address', async () => {
    const otherPage = {};
    setTop(() => otherPage);
    await start();
    expectOnlyTheNotice();
  });

  it('does the same when the browser refuses even to compare the pages', async () => {
    setTop(() => {
      throw new DOMException('Blocked a frame', 'SecurityError');
    });
    await start();
    expectOnlyTheNotice();
  });
});

describe('control: the page on its own', () => {
  it('starts the app as before', async () => {
    await start();
    expect(mockInitApp).toHaveBeenCalledTimes(1);
    expect(mockRender).toHaveBeenCalledTimes(1);
    expect(mockRender.mock.calls[0][0]).toBe(document.getElementById('root'));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
