import {
  Address,
  Message,
  MessageComputer,
  UserSecretKey,
  UserSigner
} from '@multiversx/sdk-core';
import { afterSignIn, signInProblem, watchSignIn } from '../provenSignIn';

// With native auth on (for MetaMask's Snap), a wallet's answer to a sign-in
// names the address the app then acts as, and sdk-dapp takes it at its word:
// it never checks the signature (mvxsafe's audit of 6 Nov 2026, SIN-01). So the
// app checks it: the session's address must be the key whose signature is over
// `address + token`, or a Ledger's `address + token + "{}"`. A session it
// cannot prove ends, even when the wallet's own logout fails or never answers,
// and however it came: the panel, a session restored when the page loads, or
// one written to the store while sdk-dapp's login still waits (FIN-WEB-01).
// Ported from mvxsafe's provenSignIn.test.ts.

const session = {
  address: '',
  tokenLogin: null as null | { loginToken: string; signature: string },
  logout: async () => undefined as unknown
};
const logoutAction = jest.fn(() => {
  session.address = '';
  session.tokenLogin = null;
  storeChanged();
});
const toast = jest.fn(
  async (_toast: { title: string; message: string }) => 'toast'
);
let listeners: (() => void)[] = [];
const storeChanged = () => listeners.forEach((listener) => listener());

jest.mock('lib/sdkDapp/sdkDapp.helpers', () => ({
  getAccount: () => ({ address: session.address }),
  getLoginInfo: () => ({ tokenLogin: session.tokenLogin }),
  getAccountProvider: () => ({ logout: () => session.logout() }),
  logoutAction: () => logoutAction(),
  getStore: () => ({
    subscribe: (listener: () => void) => {
      listeners.push(listener);
      return () => undefined;
    }
  }),
  ToastManager: {
    getInstance: () => ({
      createCustomToast: (shown: { title: string; message: string }) =>
        toast(shown)
    })
  }
}));

// A login token as sdk-dapp builds one: the origin, a block hash, how long it
// lasts and extra data, joined by dots. Built from its parts so that no line
// here looks like a key to the secret scan (gitleaks' generic-api-key): it is
// a made-up token, signed in each test with a key the test generates.
const BLOCK_HASH =
  'f68177510756edce45eca84b94544a6eacdfa36e69dfd3b8f24c4010d1990751';
const TOKEN = [
  Buffer.from('localhost').toString('base64url'),
  BLOCK_HASH,
  '86400',
  Buffer.from('{}').toString('base64url')
].join('.');
const key = UserSecretKey.generate();
const ADDRESS = key.generatePublicKey().toAddress().toBech32();

const signed = async (text: string) => {
  const message = new Message({
    address: new Address(ADDRESS),
    data: Buffer.from(text)
  });
  const bytes = new MessageComputer().computeBytesForSigning(message);
  return Buffer.from(await new UserSigner(key).sign(bytes)).toString('hex');
};

const signIn = async (text: string) => {
  session.address = ADDRESS;
  session.tokenLogin = { loginToken: TOKEN, signature: await signed(text) };
};

beforeEach(() => {
  logoutAction.mockClear();
  toast.mockClear();
  listeners = [];
  session.address = '';
  session.tokenLogin = null;
  session.logout = async () => {
    logoutAction();
    return true;
  };
});

test('control: a signature over the address and the token proves the address', async () => {
  await signIn(`${ADDRESS}${TOKEN}`);
  expect(await signInProblem()).toBe('');
});

test("a Ledger's signature, over the token with {} appended, proves the address too", async () => {
  await signIn(`${ADDRESS}${TOKEN}{}`);
  expect(await signInProblem()).toBe('');
});

test('a signature over anything else does not', async () => {
  await signIn(`${ADDRESS}${TOKEN}{"x":1}`);
  expect(await signInProblem()).not.toBe('');
});

test("another key's signature over the right text does not", async () => {
  const other = UserSecretKey.generate();
  const message = new Message({
    address: new Address(ADDRESS),
    data: Buffer.from(`${ADDRESS}${TOKEN}`)
  });
  const bytes = new MessageComputer().computeBytesForSigning(message);
  session.address = ADDRESS;
  session.tokenLogin = {
    loginToken: TOKEN,
    signature: Buffer.from(await new UserSigner(other).sign(bytes)).toString(
      'hex'
    )
  };
  expect(await signInProblem()).not.toBe('');
});

test('no token or no signature: not proven', async () => {
  session.address = ADDRESS;
  expect(await signInProblem()).not.toBe('');
});

test('an unproven sign-in ends and the reader is told, in mvxvest words', async () => {
  await signIn('something else');
  expect(await afterSignIn()).not.toBe('');
  expect(session.address).toBe('');
  expect(toast).toHaveBeenCalledTimes(1);
  const shown = toast.mock.calls[0][0];
  expect(shown.title).toBe('Sign-in refused');
  expect(shown.message).toMatch(
    /^mvxvest disconnected your wallet: .+\. Nothing was signed or sent\.$/
  );
});

test('a session the wallet cannot log out of still ends', async () => {
  await signIn('something else');
  session.logout = async () => {
    throw new Error('the wallet did not answer');
  };
  expect(await afterSignIn()).not.toBe('');
  expect(session.address).toBe('');
});

test('a session whose wallet never answers the logout still ends', async () => {
  jest.useFakeTimers({
    doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask']
  });
  try {
    await signIn('something else');
    session.logout = () => new Promise(() => undefined);
    const ended = afterSignIn();
    await jest.advanceTimersByTimeAsync(6000);
    expect(await ended).not.toBe('');
    expect(session.address).toBe('');
  } finally {
    jest.useRealTimers();
  }
});

test('a restored session nobody proved is ended before anything is shown', async () => {
  await signIn('something else');
  await watchSignIn();
  expect(session.address).toBe('');
  expect(toast).toHaveBeenCalledTimes(1);
});

test('control: a restored session that is proven stays', async () => {
  await signIn(`${ADDRESS}${TOKEN}`);
  await watchSignIn();
  expect(session.address).toBe(ADDRESS);
  expect(logoutAction).not.toHaveBeenCalled();
});

test('an address that arrives in the store later is checked at once, without the panel', async () => {
  await watchSignIn();
  await signIn('something else');
  storeChanged();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(session.address).toBe('');
  expect(toast).toHaveBeenCalledTimes(1);
});

test("the panel's handler and the watch on the store check one sign-in once", async () => {
  await watchSignIn();
  let answer = () => undefined as unknown;
  session.logout = () =>
    new Promise((resolve) => {
      answer = () => {
        logoutAction();
        resolve(true);
      };
    });
  await signIn('something else');
  storeChanged();
  const fromPanel = afterSignIn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  answer();
  expect(await fromPanel).not.toBe('');
  expect(logoutAction).toHaveBeenCalledTimes(1);
  expect(toast).toHaveBeenCalledTimes(1);
  expect(await afterSignIn()).toBe('');
  expect(toast).toHaveBeenCalledTimes(1);
});

test('no session: nothing to prove, nothing ended, nobody told', async () => {
  expect(await afterSignIn()).toBe('');
  expect(logoutAction).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

// Seventh audit, A7-TXT-03: a tab signed in before sign-in messages came holds
// a session with no login token at all. It still ends when the page loads, but
// its reader did nothing wrong: they are asked to connect again, not told the
// sign-in was refused. A token whose signature fails, or a session written to
// the store later, is still refused.
describe('a session from before sign-in messages', () => {
  const restoredWithout = (tokenLogin: typeof session.tokenLogin) => {
    session.address = ADDRESS;
    session.tokenLogin = tokenLogin;
  };

  it('restored when the page loads with no token at all: ended, and the reader asked to connect again', async () => {
    restoredWithout(null);
    await watchSignIn();
    expect(session.address).toBe('');
    expect(toast).toHaveBeenCalledTimes(1);
    const shown = toast.mock.calls[0][0];
    expect(shown.title).toBe('Connect again');
    expect(shown.message).toMatch(/sign a sign-in message/);
    expect(shown.message).toMatch(/Nothing was signed or sent\.$/);
    expect(shown.message).not.toMatch(/refused|did not prove/);
    expect(shown.message).not.toMatch(/[–—]|, (and|or) /);
  });

  it('control: restored with a token whose signature fails: Sign-in refused', async () => {
    await signIn('something else');
    await watchSignIn();
    expect(session.address).toBe('');
    expect(toast.mock.calls[0][0].title).toBe('Sign-in refused');
  });

  it('control: restored with a token and no signature: Sign-in refused', async () => {
    restoredWithout({ loginToken: TOKEN, signature: '' });
    await watchSignIn();
    expect(session.address).toBe('');
    expect(toast.mock.calls[0][0].title).toBe('Sign-in refused');
  });

  it('control: no token, written to the store after the page loaded: Sign-in refused', async () => {
    await watchSignIn();
    restoredWithout(null);
    storeChanged();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(session.address).toBe('');
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0].title).toBe('Sign-in refused');
  });

  it("control: no token, from the panel's handler: Sign-in refused", async () => {
    restoredWithout(null);
    expect(await afterSignIn()).not.toBe('');
    expect(session.address).toBe('');
    expect(toast.mock.calls[0][0].title).toBe('Sign-in refused');
  });
});
