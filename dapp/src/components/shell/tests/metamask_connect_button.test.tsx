// The Connect button names MetaMask among the wallets, and every sign-in the
// panel completes is proven before the app acts as its address (mvxsafe's
// audit of 6 Nov 2026, SIN-01): the panel's handler runs the check.

import { render, screen } from '@testing-library/react';
import { ConnectButton } from '../ConnectButton';

const mockInit = jest.fn();
const mockAfterSignIn = jest.fn(async () => '');

jest.mock('lib', () => ({
  useGetIsLoggedIn: () => false,
  useGetAccount: () => ({ address: '' }),
  getAccountProvider: () => ({ logout: async () => undefined }),
  UnlockPanelManager: {
    init: (options: unknown) => {
      mockInit(options);
      return { openUnlockPanel: () => undefined };
    }
  }
}));
jest.mock('chain/provenSignIn', () => ({
  afterSignIn: () => mockAfterSignIn()
}));

beforeEach(() => {
  mockInit.mockClear();
  mockAfterSignIn.mockClear();
});

it('names MetaMask with the other wallets', () => {
  render(<ConnectButton />);
  expect(screen.getByText('Connect').getAttribute('title')).toMatch(
    /xPortal, the browser extension, a Ledger, the web wallet or MetaMask/
  );
});

it("proves every sign-in the panel completes, before the panel's handler returns", async () => {
  render(<ConnectButton />);
  screen.getByText('Connect').click();
  const options = mockInit.mock.calls[0][0] as {
    allowedProviders: string[];
    loginHandler: () => Promise<void>;
  };
  expect(options.allowedProviders).toContain('metamask');
  await options.loginHandler();
  expect(mockAfterSignIn).toHaveBeenCalledTimes(1);
});
