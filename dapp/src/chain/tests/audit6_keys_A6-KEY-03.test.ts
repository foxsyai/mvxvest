// Sixth audit, keys, A6-KEY-03: the first audit's RT1 fix rests on an order
// the API does not have.
//
// chain/reads.ts keysHeld: "The API lists them oldest first and refuses to page
// past 10,000 [...] past it, the keys of the newest vestings are asked about by
// name". The API lists a wallet's keys by the text of their identifier, not by
// age: VESTKEY-8f217c-0100 (key 256) comes before VESTKEY-8f217c-02 (key 2).
// Read on devnet and on mainnet on 5 Dec 2026 with the dApp's own query.
//
// So after a flood past the window it is not the dust that drops out, it is
// whatever sorts last: a wallet's own key 200 (…-c8) sorts after every
// four-digit identifier from …-012c to …-289f. With 10,100 dust keys numbered
// 300 to 10,399 the API's 10,000 are all dust, the by-name pass asks only above
// the highest number listed, and vesting 200 is gone from My vestings, from
// Claim all and from the wallet's public Address page.
//
// The API below answers as the live one does: the list by identifier text, no
// page past 10,000, held keys by name (identifiers=, 100 at most), the count,
// and a gateway's whole ESDT list, so a fix may use any of them.

import { claimableVestings } from 'chain/mine';

const COLLECTION = 'VESTKEY-8f217c';
// The devnet test wallet of the repository's devnet config.
const WALLET = 'erd1qj8t37p66pkfswnyq434rme4c9c7a6qsexl6n6ggn0dt3zndf6cqr9lekl';
const WINDOW = 10_000;
// The wallet's own vesting, older than every dust key.
const OWN = 200;
const FIRST_DUST = 300;

const hexOf = (nonce: number) => {
  const hex = nonce.toString(16);
  return hex.length % 2 ? `0${hex}` : hex;
};
const idOf = (nonce: number) => `${COLLECTION}-${hexOf(nonce)}`;

const state = {
  /** Nonces held, in the order the API lists them. */
  listed: [] as number[],
  held: new Set<number>(),
  count: 0
};
/** The wallet holds its own key and `dust` newer ones; `order` is the API's. */
const hold = (dust: number, order: 'identifier' | 'oldest first') => {
  const nonces = [OWN];
  for (let i = 0; i < dust; i++) nonces.push(FIRST_DUST + i);
  state.held = new Set(nonces);
  state.count = FIRST_DUST + dust - 1;
  state.listed =
    order === 'identifier'
      ? [...nonces].sort((a, b) => (idOf(a) < idOf(b) ? -1 : 1))
      : [...nonces].sort((a, b) => a - b);
};

const refused = (path: string) =>
  Object.assign(new Error(`${path} answered 400`), {
    status: 400,
    retryable: false
  });
const answer = (path: string): unknown => {
  const url = new URL(`https://devnet-api.multiversx.com${path}`);
  if (url.pathname === `/accounts/${WALLET}/nfts/count`) return state.held.size;
  if (url.pathname !== `/accounts/${WALLET}/nfts`)
    throw new Error(`unexpected ${path}`);
  const size = Number(url.searchParams.get('size') ?? 25);
  const from = Number(url.searchParams.get('from') ?? 0);
  if (from + size > WINDOW) throw refused(path);
  const names = url.searchParams.get('identifiers');
  if (names !== null) {
    const asked = names.split(',');
    if (asked.length > 100) throw refused(path);
    return [...state.held]
      .filter((nonce) => asked.includes(idOf(nonce)))
      .map((nonce) => ({ nonce }));
  }
  return state.listed.slice(from, from + size).map((nonce) => ({ nonce }));
};
/** A gateway's list of everything the wallet holds, for a fix that reads it. */
const gateway = (path: string) => ({
  ok: path === `/address/${WALLET}/esdt`,
  status: path === `/address/${WALLET}/esdt` ? 200 : 404,
  json: async () => ({
    code: 'successful',
    data: {
      esdts: Object.fromEntries(
        [...state.held].map((nonce) => [
          idOf(nonce),
          { balance: '1', nonce, tokenIdentifier: idOf(nonce) }
        ])
      )
    }
  })
});

jest.mock('chain/network', () => ({
  apiUrl: 'https://devnet-api.multiversx.com',
  api: jest.fn(async (path: string) => answer(path)),
  fresh: jest.fn(async (path: string) => ({
    ok: true,
    status: 200,
    json: async () => answer(path)
  })),
  freshGateway: jest.fn(async (path: string) => gateway(path))
}));
// Each vesting mints one claim key in order: a key's nonce is its vesting's id.
jest.mock('chain/vesting', () => ({
  vesting: {
    vestingCount: async () => state.count,
    vestings: async (ids: number[]) =>
      ids.map((id) => ({ id, claimNonce: id, claimable: 1n })),
    vestingByClaimNonce: async (nonce: number) => nonce,
    vesting: async (id: number) => ({ id, claimNonce: id, claimable: 1n })
  }
}));

const idsListed = async () =>
  (await claimableVestings(WALLET, COLLECTION)).map((v) => v.id);

describe("A6-KEY-03: a wallet's own key after a flood of dust keys", () => {
  it('control: under the window every key is listed, whatever the order', async () => {
    hold(9_700, 'identifier');
    const ids = await idsListed();
    expect(ids).toContain(OWN);
    expect(ids).toHaveLength(9_701);
  });

  it('control: if the API did list oldest first, the old key would stay in view', async () => {
    hold(10_100, 'oldest first');
    expect(await idsListed()).toContain(OWN);
  });

  it('with 10,100 newer dust keys, vesting 200 is still found', async () => {
    hold(10_100, 'identifier');
    // The live order: key 300 (…-012c) first, the old key 200 (…-c8) last.
    expect(state.listed[0]).toBe(FIRST_DUST);
    expect(state.listed[state.listed.length - 1]).toBe(OWN);
    expect(await idsListed()).toContain(OWN);
  });
});
