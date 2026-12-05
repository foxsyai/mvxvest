/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://devnet.mvxvest.io/guide"}
 */
// Sixth audit, fix of A6-FRK-05: the alert that a page is a copy stays silent
// on the address the build names. So does a local preview (every other test
// file runs at http://localhost/ and sees no alert). This page runs at
// devnet.mvxvest.io.

import { render, screen } from '@testing-library/react';
import { HostCheck } from '../HostCheck';

jest.mock('config', () => {
  const state = { siteHost: 'devnet.mvxvest.io' };
  return {
    __esModule: true,
    mockState: state,
    get siteHost() {
      return state.siteHost;
    }
  };
});
const mockConfig: { siteHost: string } = jest.requireMock('config').mockState;

const alert = () => {
  const view = render(<HostCheck />);
  const text = screen.queryByRole('alert')?.textContent ?? null;
  view.unmount();
  return text;
};

it('is silent on the address the build names', () => {
  expect(window.location.hostname).toBe('devnet.mvxvest.io');
  mockConfig.siteHost = 'devnet.mvxvest.io';
  expect(alert()).toBeNull();
});

it('a build for another address names both', () => {
  mockConfig.siteHost = 'mvxvest.io';
  expect(alert()).toMatch(
    /This page is at devnet\.mvxvest\.io, not at mvxvest\.io\. It is a copy/
  );
});

it('a build that names no address says so', () => {
  mockConfig.siteHost = '';
  expect(alert()).toMatch(/an address this build was not made for/);
});
