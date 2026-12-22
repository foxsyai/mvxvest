// Eighth audit, backlog: refusedPayouts reads the wallet's failures in pages, and
// the cache keeps each page on its own. A page 1 read anew next to a page 2 from
// the cache missed the failure that a newer one had pushed from the first to the
// second. A later page is now never older than the one before it.
//
// Read through the real cache of chain/network, with a stand-in for the API.

import { refusedPayouts } from '../reads';
import bounced from './fixtures/audit5-bounced-claim.json';

jest.mock('config', () => jest.requireActual('config/config.devnet'));

const WALLET = bounced.sender;
let listed: Record<string, unknown>[] = [];

const unbooked = (n: number) => ({
  txHash: `own-${n}`,
  status: 'fail',
  sender: WALLET,
  receiver: WALLET,
  function: 'claim',
  timestamp: bounced.timestamp + 1000 + n,
  results: []
});

beforeEach(() => {
  global.fetch = jest.fn(async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    const from = Number(searchParams.get('from') ?? 0);
    const size = Number(searchParams.get('size') ?? 25);
    return {
      ok: true,
      status: 200,
      json: async () =>
        pathname.startsWith('/nfts/') ? {} : listed.slice(from, from + size)
    };
  }) as any;
});

it('a refused payout pushed to the next page is still found', async () => {
  // The last of page 1, before five older failures.
  listed = [
    ...Array.from({ length: 24 }, (_, n) => unbooked(n)),
    bounced,
    ...Array.from({ length: 5 }, (_, n) => unbooked(100 + n))
  ];
  expect((await refusedPayouts(WALLET)).map((r) => r.txHash)).toEqual([
    bounced.txHash
  ]);
  // One more failure moves it to page 2; page 1 alone has left the cache.
  listed = [unbooked(999), ...listed];
  window.dispatchEvent(
    new CustomEvent('mvxvest:stale', { detail: ['&from=0&'] })
  );
  expect((await refusedPayouts(WALLET)).map((r) => r.txHash)).toEqual([
    bounced.txHash
  ]);
});
