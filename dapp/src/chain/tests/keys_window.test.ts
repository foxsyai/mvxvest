// Past the API's 10,000-item window the keys the list left out are asked
// about by name, so a vesting created after a wallet was flooded with dust
// still shows (red team RT1, the path its proof does not reach). The API
// lists keys by the text of their identifier, not oldest first (sixth audit,
// A6-KEY-03): the mock does the same, so the keys left out are old ones too.

import { keysHeld } from '../reads';

const HELD_OLD = 10_400;
const NEWEST = 12_000;
const asked: string[] = [];

const idOf = (nonce: number) => {
  const hex = nonce.toString(16);
  return `VESTKEY-f56bea-${hex.length % 2 ? `0${hex}` : hex}`;
};
// Held: the keys of vestings 1 to 10,400 and the newest vesting's key.
const held = [
  ...Array.from({ length: HELD_OLD }, (_, i) => i + 1),
  NEWEST
].sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1));

jest.mock('../network', () => ({
  api: async (path: string) => {
    asked.push(path);
    const url = new URL(`https://api.multiversx.com${path}`);
    const identifiers = url.searchParams.get('identifiers');
    if (identifiers) {
      const names = identifiers.split(',');
      return held
        .filter((nonce) => names.includes(idOf(nonce)))
        .map((nonce) => ({ nonce }));
    }
    const from = Number(url.searchParams.get('from'));
    const size = Number(url.searchParams.get('size'));
    if (from + size > 10_000)
      throw Object.assign(new Error('400'), { status: 400 });
    return held.slice(from, from + size).map((nonce) => ({ nonce }));
  }
}));

it('finds the newest key past the window, and the old ones the list left out', async () => {
  const nonces = await keysHeld('erd1...', 'VESTKEY-f56bea', NEWEST);
  expect(nonces).toContain(NEWEST);
  expect(nonces).toContain(10_000);
  // Key 255 (…-ff) sorts after every four-digit identifier: not listed.
  expect(held.indexOf(255)).toBeGreaterThanOrEqual(10_000);
  expect(nonces).toContain(255);
  expect(nonces).toHaveLength(HELD_OLD + 1);
  // Never a page past the window.
  expect(asked.some((path) => /from=10000/.test(path))).toBe(false);
});
