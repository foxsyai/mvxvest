// Eighth audit, open point 3: a refused payout could be pushed off the notice.
// refusedPayouts read the newest 25 failed claims and cancels of the wallet's
// account. The API lists there every transaction the wallet sends or receives:
// measured on devnet on 21 Dec 2026, the fixture's wallet holds a failed
// transfer that another address sent it. A transfer that names `claim` as its
// function is listed under that function, as the fixture's own claim (a
// MultiESDTNFTTransfer) is. So 25 such transfers, a few fees each, hid the
// refused payout, and so did 25 of the wallet's own failures the contract never
// booked. The stand-in below filters and pages as the API does.

import { refusedPayouts } from '../reads';
import bounced from './fixtures/audit5-bounced-claim.json';

jest.mock('config', () => jest.requireActual('config/config.devnet'));

const WALLET = bounced.sender;
const OTHER = 'erd1qqqqqqqqqqqqqpgqqurswpc8qurswpc8qurswpc8qurswpc8qurs49w2y5';

/** The wallet's failed claims and cancels, newest first, as the API holds them. */
let listed: Record<string, unknown>[] = [];
const asked: string[] = [];

jest.mock('../network', () => ({
  api: async (path: string) => {
    asked.push(path);
    if (path.startsWith('/nfts/')) return {};
    const query = new URLSearchParams(path.split('?')[1]);
    const sender = query.get('sender');
    const from = Number(query.get('from') ?? 0);
    const size = Number(query.get('size') ?? 25);
    return listed
      .filter((tx) => !sender || tx.sender === sender)
      .slice(from, from + size);
  }
}));

/** A failed claim the contract never booked: no event of the contract. */
const unbooked = (n: number, sender: string) => ({
  txHash: `${sender === WALLET ? 'own' : 'foreign'}-${n}`,
  status: 'fail',
  sender,
  receiver: WALLET,
  function: 'claim',
  timestamp: bounced.timestamp + 1000 + n,
  results: []
});

beforeEach(() => {
  listed = [];
  asked.length = 0;
});

describe('a refused payout stays on the notice', () => {
  it('when other addresses sent the wallet 25 failed transfers that name claim', async () => {
    listed = [
      ...Array.from({ length: 25 }, (_, n) => unbooked(n, OTHER)),
      bounced
    ];
    const refused = await refusedPayouts(WALLET);
    expect(refused.map((r) => r.txHash)).toEqual([bounced.txHash]);
  });

  it('when the wallet itself has 25 newer failures the contract never booked', async () => {
    listed = [
      ...Array.from({ length: 25 }, (_, n) => unbooked(n, WALLET)),
      bounced
    ];
    const refused = await refusedPayouts(WALLET);
    expect(refused.map((r) => r.txHash)).toEqual([bounced.txHash]);
  });

  it('asks only for what the wallet sent', async () => {
    listed = [bounced];
    await refusedPayouts(WALLET);
    const reads = asked.filter((path) => path.includes('/transactions'));
    expect(reads.length).toBeGreaterThan(0);
    for (const path of reads) expect(path).toContain(`sender=${WALLET}`);
  });

  it('reads a bounded number of pages', async () => {
    listed = Array.from({ length: 1000 }, (_, n) => unbooked(n, WALLET));
    await expect(refusedPayouts(WALLET)).resolves.toEqual([]);
    expect(
      asked.filter((path) => path.includes('/transactions')).length
    ).toBeLessThanOrEqual(8);
  });
});
