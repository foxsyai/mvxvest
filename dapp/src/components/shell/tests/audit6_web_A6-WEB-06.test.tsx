// Sixth audit, WEB (A6-WEB-06): once the code check has passed, a check that
// fails says nothing.
//
// The fourth audit (DT-3) made the banner say when the contract's code and
// owner could not be checked, and made it check again every five minutes and
// when the tab comes back, "so a tab left open notices an upgrade". The words
// are shown only while there is no earlier answer: `(error && !data)`. After
// one good answer, every later check that fails keeps that answer and shows
// nothing, for as long as the tab stays open: the page looks exactly like one
// whose contract was checked a minute ago and found right. The tab left open
// (a treasury's dashboard, a Create page filled in the morning) is the case
// the repeated check was added for.
//
// Nobody outside can make one visitor's read fail, so this is no way in; it
// is the fourth audit's promise not kept on the second and later checks.
//
// Expected once fixed: when the checks have failed for longer than a check
// or two (here: twenty minutes), the page says the contract could not be
// checked, as it does when the first check fails.

import { act, render, screen } from '@testing-library/react';
import { contractAddress, contractCodeHashes, ownerMultisig } from 'config';
import { CodeCheck } from '../CodeCheck';

const mockApi = jest.fn();
jest.mock('chain/network', () => ({
  api: (...args: unknown[]) => mockApi(...args)
}));

const base64 = (hex: string) => Buffer.from(hex, 'hex').toString('base64');

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
};

/** The banner, or any text that says the contract could not be checked. */
const bannerText = () =>
  screen.queryByRole('alert')?.textContent ??
  screen.queryByRole('status')?.textContent ??
  screen.queryByText(/could not (be )?(check|verif|read)|not (been )?checked/i)
    ?.textContent ??
  null;

const rightAnswer = () => ({
  address: contractAddress,
  codeHash: base64(contractCodeHashes[0]),
  ownerAddress: ownerMultisig
});

const minutes = async (count: number) => {
  for (let minute = 0; minute < count; minute++) {
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await flush();
  }
};

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
});
afterEach(() => {
  jest.useRealTimers();
  mockApi.mockReset();
});

describe('audit 6, WEB: the code check after its first answer', () => {
  // The control: while every check answers and finds the contract right,
  // there is nothing to say.
  it('stays silent while the checks keep passing', async () => {
    mockApi.mockResolvedValue(rightAnswer());
    render(<CodeCheck />);
    await flush();
    await minutes(20);
    expect(mockApi.mock.calls.length).toBeGreaterThan(1);
    expect(bannerText()).toBeNull();
  });

  // The second control: a first check that fails is said (the fourth audit).
  it('says so when the first check fails', async () => {
    mockApi.mockRejectedValue(
      new Error(`/accounts/${contractAddress} answered 429`)
    );
    render(<CodeCheck />);
    await flush();
    expect(bannerText()).toMatch(/could not|not (be )?checked|unable/i);
  });

  it('says so when the checks after the first one keep failing', async () => {
    mockApi.mockResolvedValue(rightAnswer());
    render(<CodeCheck />);
    await flush();
    expect(bannerText()).toBeNull();

    // From now on the API refuses this visitor (a rate limit, an outage).
    mockApi.mockRejectedValue(
      new Error(`/accounts/${contractAddress} answered 429`)
    );
    await minutes(20);
    // At least two checks were tried and failed since the good answer.
    expect(mockApi.mock.calls.length).toBeGreaterThanOrEqual(3);
    // Today: null. The contract may have been upgraded since; the page
    // would not know and does not say that it does not know.
    expect(bannerText()).toMatch(/could not|not (be )?checked|unable/i);
  });
});
