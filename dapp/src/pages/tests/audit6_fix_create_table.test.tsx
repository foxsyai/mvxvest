// Sixth audit, A6-SGN-02, the fix on the page: Create says which line it took
// for a header and shows each vesting it will create (line, address, exact
// amount) under the box and in the review, not only their count and sum. The
// review's table is the vestings it froze and signs.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Create } from '../Create';

const A = 'erd14e7zqk5qz47fu7z75rmvzrzt5cvmffe9n7s73679xt6khu09erksehgl4u';
const B = 'erd1knjjk9nvl6tey3k0w0wfq964zpfu3gdm84ex6nqmz7plvq69je5sgkalrf';
const C = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';

const prepareMock = jest.fn();
const createBatchMock = jest.fn();

jest.mock('lib', () => ({
  useGetAccount: () => ({
    address: 'erd16pe79ay2m6g7ap9vpshvvqaqc3ayplwuqw0rkwj2gqvv0egn0wjsyzvjwd'
  }),
  useGetIsLoggedIn: () => true
}));
jest.mock('chain/network', () => ({
  explorerUrl: 'https://devnet-explorer.multiversx.com'
}));
jest.mock('chain/send', () => ({
  prepare: (...args: unknown[]) => prepareMock(...args),
  send: jest.fn()
}));
jest.mock('chain/reads', () => ({
  balancesOf: async () => [
    {
      identifier: 'TFOX-d61b09',
      ticker: 'TFOX',
      name: 'TFOX',
      decimals: 18,
      balance: 10n ** 30n
    }
  ],
  createdIdsOf: async () => [],
  outcomeOf: async () => ({ status: 'pending' })
}));
jest.mock('chain/vesting', () => ({
  vesting: {
    fee: async () => 0n,
    tokenFee: async () => 0,
    creationPaused: async () => false,
    limits: async () => ({
      maxBatch: 50,
      maxBatchCancelable: 33,
      maxTranches: 120,
      maxLabelLen: 64,
      maxHorizon: 30 * 365 * 86_400,
      maxPage: 100
    }),
    create: async () => ({ data: new Uint8Array(10), gasLimit: 1n }),
    createBatch: (...args: unknown[]) => createBatchMock(...args)
  }
}));

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
};

beforeEach(() => {
  prepareMock.mockReset();
  createBatchMock.mockReset();
  prepareMock.mockImplementation(async (_sender: string, txs: any[]) => ({
    transactions: txs,
    problems: txs.map(() => null)
  }));
  createBatchMock.mockImplementation(async () => ({
    data: new Uint8Array(10),
    gasLimit: 1n
  }));
});

const open = async () => {
  render(
    <MemoryRouter>
      <Create />
    </MemoryRouter>
  );
  await flush();
  fireEvent.change(screen.getByDisplayValue('Choose a token'), {
    target: { value: 'TFOX-d61b09' }
  });
  fireEvent.click(screen.getByText('From a CSV'));
  await flush();
  return screen.getByPlaceholderText(/address,amount/) as HTMLTextAreaElement;
};

/** Each table of vestings on the page, as its rows: line, address, amount
 * (the ticker is a span of its own, set apart by a margin). */
const tables = () =>
  screen.queryAllByRole('region').map((region) =>
    within(region)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
      )
  );

describe('A6-SGN-02 fix: what the page shows of the list', () => {
  it('names the line it took for a header, in words that stay visible', async () => {
    const box = await open();
    fireEvent.change(box, {
      target: { value: `wallet;tokens\n${A};1000\n${B};2500.5` }
    });
    await flush();
    expect(
      screen.getByText(/Line 1 is taken as the header, not as a vesting/)
    ).toBeTruthy();
    expect(screen.getByText('wallet;tokens')).toBeTruthy();
  });

  it('shows each vesting under the box: line, whole address, exact amount', async () => {
    const box = await open();
    fireEvent.change(box, {
      target: {
        value: `address,amount\n${A},1000\n\n${B},2500.123456789012345678\n${C},10`
      }
    });
    await flush();
    expect(tables()).toEqual([
      [
        ['2', A, '1,000TFOX'],
        ['4', B, '2,500.123456789012345678TFOX'],
        ['5', C, '10TFOX']
      ],
      // The review, before it opens: the same, with its title and count.
      [
        ['2', A, '1,000TFOX'],
        ['4', B, '2,500.123456789012345678TFOX'],
        ['5', C, '10TFOX']
      ]
    ]);
    expect(screen.getByText('Who receives what')).toBeTruthy();
    expect(screen.getByText('(3 vestings)')).toBeTruthy();
  });

  it('names the line it refuses and why', async () => {
    const box = await open();
    fireEvent.change(box, {
      target: { value: `${A},10 000\n${B},1` }
    });
    await flush();
    expect(screen.getByText(/Fix these lines first/)).toBeTruthy();
    expect(
      screen.getByText(/Line 1: A special space or line break \(U\+00A0\)/)
    ).toBeTruthy();
  });

  it('the review shows the vestings it froze and is signing, with their lines', async () => {
    const box = await open();
    fireEvent.change(box, {
      target: { value: `address,amount\n${A},1000\n${B},2500` }
    });
    fireEvent.click(screen.getByText('Cannot be cancelled'));
    await flush();
    fireEvent.click(screen.getByText('Check and sign'));
    await flush();
    // What the review builds from: the same two vestings.
    expect(
      createBatchMock.mock.calls[0][2].map((v: any) => [v.beneficiary, v.total])
    ).toEqual([
      [A, 1000n * 10n ** 18n],
      [B, 2500n * 10n ** 18n]
    ]);
    const review = tables()[1];
    expect(review).toEqual([
      ['2', A, '1,000TFOX'],
      ['3', B, '2,500TFOX']
    ]);
  });
});
