// What cancel key holders can pull back from the vestings of a token older
// than the newest ones the Token page lists (sixth audit, A6-KEY-01): read up
// to the list and no further, at most `limit` in all. It says how many of the
// oldest were left out.

import { olderPullable } from '../mine';

const asked: [number, number][] = [];
const cancelableIds = new Set<number>();

jest.mock('../reads', () => ({ keysHeld: async () => [] }));
jest.mock('../vesting', () => ({
  vesting: {
    // The contract's index by token: oldest first, ids 1, 2, 3 and so on.
    idsByToken: async (_token: string, from: number, size: number) => {
      asked.push([from, size]);
      return Array.from({ length: size }, (_, i) => from + i + 1);
    },
    vestings: async (ids: number[]) =>
      ids.map((id) => ({
        id,
        total: 1_000n,
        vested: 100n,
        cancelable: cancelableIds.has(id) || id === 3,
        // Vesting 3 was cancelled already: nothing more to pull back.
        cancelledAt: id === 3 ? 1 : 0
      }))
  }
}));

beforeEach(() => {
  asked.length = 0;
  cancelableIds.clear();
});

it('reads every vesting older than the list and stops where the list starts', async () => {
  cancelableIds.add(1);
  cancelableIds.add(101);
  const older = await olderPullable('LOCK-123abc', 2_101, 2_000);
  expect(older).toEqual({ pullable: 1_800n, unread: 0 });
  expect(asked).toEqual([
    [0, 100],
    [100, 1]
  ]);
});

it('reads at most the limit in all and names the oldest it left out', async () => {
  cancelableIds.add(1);
  cancelableIds.add(5_000);
  const older = await olderPullable('LOCK-123abc', 12_001, 2_000, 10_000);
  // Vestings 2,002 to 10,001 are read: 5,000 is counted, 1 is not.
  expect(older).toEqual({ pullable: 900n, unread: 2_001 });
  expect(asked[0]).toEqual([2_001, 100]);
  expect(asked[asked.length - 1]).toEqual([9_901, 100]);
  expect(asked).toHaveLength(80);
});

it('reads nothing when the list holds them all', async () => {
  expect(await olderPullable('LOCK-123abc', 40, 40)).toEqual({
    pullable: 0n,
    unread: 0
  });
  expect(asked).toEqual([]);
});

it('stops reading once the page is gone', async () => {
  let pages = 0;
  await expect(
    olderPullable('LOCK-123abc', 2_500, 2_000, 10_000, () => ++pages > 2)
  ).rejects.toThrow('no longer shown');
  expect(asked).toHaveLength(2);
});
