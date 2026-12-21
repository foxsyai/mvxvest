// Eighth audit, nr 22: anyone can send a wallet vestings of tokens of their
// own. The filter gives the 30 tokens with the fewest vestings a button and
// only counted the rest, so 30 dust tokens of one vesting each left the real
// token without any way to choose it.

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Vesting } from 'vesting/client';
import { TokenFilter } from '../VestingList';

const mockReads: string[] = [];
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com',
  api: async (path: string) => {
    mockReads.push(path);
    return { ticker: path.split('/')[2], decimals: 0 };
  }
}));

const of = (token: string) => ({ token }) as Vesting;
const dust = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    of(`DUST${String(i).padStart(3, '0')}-aaaaaa`)
  );
const REAL = [of('FOXSY-5d5f3e'), of('FOXSY-5d5f3e')];

const Page = ({ list }: { list: Vesting[] }) => {
  const [value, setValue] = useState<string | null>(null);
  return (
    <>
      <TokenFilter list={list} value={value} onChange={setValue} />
      <output>{value ?? 'all'}</output>
    </>
  );
};
const show = async (list: Vesting[]) => {
  render(<Page list={list} />);
  await act(async () => undefined);
};
const chosen = () => screen.getByRole('status').textContent;

beforeEach(() => {
  mockReads.length = 0;
});

describe('the token filter under dust', () => {
  it('the real token can still be chosen, and left again', async () => {
    await show([...dust(200), ...REAL]);
    const more = screen.getByRole('combobox', { name: /more tokens/i });
    await userEvent.selectOptions(more, 'FOXSY-5d5f3e');
    expect(chosen()).toBe('FOXSY-5d5f3e');
    expect((more as HTMLSelectElement).value).toBe('FOXSY-5d5f3e');
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(chosen()).toBe('all');
    expect((more as HTMLSelectElement).value).toBe('');
  });

  it('every token is offered once, and only the buttons cost a read', async () => {
    await show([...dust(200), ...REAL]);
    // All, 30 buttons, and the other 171 in the list.
    expect(screen.getAllByRole('button')).toHaveLength(31);
    expect(screen.getAllByRole('option')).toHaveLength(1 + 171);
    expect(mockReads).toHaveLength(30);
  });

  it('30 tokens or fewer need no list', async () => {
    await show([...dust(29), ...REAL]);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(31);
  });
});
