// Eighth audit, backlog: a token past the filter's buttons is chosen from a list
// of bare identifiers, which never said "unverified" as the buttons do. Naming
// each would cost a read per token, which is what the list is there to spare. The
// one that is chosen is read, and shown as the buttons show theirs.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { Vesting } from 'vesting/client';
import { TokenFilter } from '../VestingList';

const mockReads: string[] = [];
jest.mock('chain/network', () => ({
  explorerUrl: 'https://explorer.multiversx.com',
  api: async (path: string) => {
    mockReads.push(path);
    return { ticker: path.split('/')[2].split('-')[0], decimals: 0 };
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
beforeEach(() => {
  mockReads.length = 0;
});

const choose = async (token: string) => {
  fireEvent.change(screen.getByRole('combobox', { name: /more tokens/i }), {
    target: { value: token }
  });
  for (let i = 0; i < 5; i++) await act(async () => undefined);
};

describe('a token chosen from the list', () => {
  it('is said to be unverified, for one read', async () => {
    await show([...dust(200), ...REAL]);
    const reads = mockReads.length;
    expect(screen.queryByTitle('FOXSY-5d5f3e')).toBeNull();
    await choose('FOXSY-5d5f3e');
    expect(screen.getByTitle('FOXSY-5d5f3e').textContent).toMatch(
      /^FOXSY 2.*unverified$/
    );
    expect(mockReads).toHaveLength(reads + 1);
  });

  it('leaves no button behind when all are shown again (control)', async () => {
    await show([...dust(200), ...REAL]);
    await choose('FOXSY-5d5f3e');
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(screen.queryByTitle('FOXSY-5d5f3e')).toBeNull();
  });
});
