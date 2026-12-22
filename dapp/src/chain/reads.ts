// Reads from the public API: what a wallet holds (keys, tokens, EGLD), what a
// token is, and the history of a vesting from the contract's events. Nothing
// here signs or sends.

import { Address } from '@multiversx/sdk-core';
import { contractAddress } from 'config';
import { EGLD } from 'vesting/client';
import { api, fresh, freshGateway } from './network';

export interface TokenInfo {
  identifier: string;
  ticker: string;
  name: string;
  decimals: number;
  /** Logo, when the token has registered assets. */
  icon?: string;
  /**
   * The token has registered assets (a logo and a description reviewed by
   * MultiversX). A look-alike "FOXSY-abc123" has none, and its ticker reads
   * exactly like the real FOXSY's (red team RT2).
   */
  verified?: boolean;
  /** Who can change the token, and what they can still do to every balance. */
  owner?: string;
  isPaused?: boolean;
  canPause?: boolean;
  canFreeze?: boolean;
  canWipe?: boolean;
  canAddSpecialRoles?: boolean;
  canUpgrade?: boolean;
  canChangeOwner?: boolean;
  /** A transfer role is set: only the addresses holding it can move the token. */
  transferRole?: boolean;
  /**
   * An address holds a mint role now, which it can keep after the settings that
   * allowed it were turned off (eighth audit, nr 21).
   */
  mintRole?: boolean;
  /**
   * Who holds it, and whether each is a smart contract, which mints only what
   * its code allows (review of the eighth audit's repairs).
   */
  mintRoleHolders?: { address: string; contract: boolean }[];
}

/** "TFOX" from "TFOX-d61b09": the API's ticker is the full id when a token has no assets. */
const tickerOf = (ticker: string | undefined, identifier: string) =>
  (ticker || identifier).split('-')[0];

export const EGLD_INFO: TokenInfo = {
  identifier: EGLD,
  ticker: 'EGLD',
  name: 'EGLD',
  decimals: 18,
  verified: true
};

const isContract = (address: string): boolean => {
  try {
    return Address.newFromBech32(address).isSmartContract();
  } catch {
    return false;
  }
};

const holdersOf = (token: any, name: RegExp) =>
  (token.roles ?? [])
    .filter((entry: any) =>
      (entry?.roles ?? []).some((role: string) => name.test(role))
    )
    .map((entry: any) => {
      const address = typeof entry?.address === 'string' ? entry.address : '';
      return { address, contract: address !== '' && isContract(address) };
    });

const hasRole = (token: any, name: RegExp): boolean =>
  (token.roles ?? []).some((entry: any) =>
    (entry?.roles ?? []).some((role: string) => name.test(role))
  );

/** What the API knows about a fungible token; EGLD needs no call. */
export const tokenInfo = async (identifier: string): Promise<TokenInfo> => {
  if (identifier === EGLD || identifier === 'EGLD') return EGLD_INFO;
  const token = await api<any>(`/tokens/${identifier}`);
  return {
    identifier,
    ticker: tickerOf(token.ticker, identifier),
    name: token.name ?? identifier,
    decimals: Number(token.decimals ?? 0),
    icon: token.assets?.svgUrl ?? token.assets?.pngUrl,
    verified: Boolean(token.assets),
    owner: token.owner,
    isPaused: token.isPaused === true,
    canPause: token.canPause === true,
    canFreeze: token.canFreeze === true,
    canWipe: token.canWipe === true,
    canAddSpecialRoles: token.canAddSpecialRoles === true,
    canUpgrade: token.canUpgrade === true,
    canChangeOwner: token.canChangeOwner === true,
    // The protocol's ESDTTransferRole; matched loosely, as the API's names
    // of roles vary (ESDTRoleLocalBurn, ESDTRoleBurnForAll).
    transferRole: hasRole(token, /transfer/i),
    mintRole: hasRole(token, /mint/i),
    mintRoleHolders: holdersOf(token, /mint/i)
  };
};

export interface Balance extends TokenInfo {
  balance: bigint;
}

/** EGLD and every fungible token an address holds, largest first by name. */
export const balancesOf = async (address: string): Promise<Balance[]> => {
  const [account, tokens] = await Promise.all([
    api<any>(`/accounts/${address}`),
    api<any[]>(`/accounts/${address}/tokens?size=500&includeMetaESDT=false`)
  ]);
  const list: Balance[] = [
    { ...EGLD_INFO, balance: BigInt(account.balance ?? '0') }
  ];
  for (const token of tokens ?? []) {
    if (token.type && token.type !== 'FungibleESDT') continue;
    list.push({
      identifier: token.identifier,
      ticker: tickerOf(token.ticker, token.identifier),
      name: token.name ?? token.identifier,
      decimals: Number(token.decimals ?? 0),
      icon: token.assets?.svgUrl ?? token.assets?.pngUrl,
      balance: BigInt(token.balance ?? '0')
    });
  }
  return list;
};

const hexOf = (n: number) => {
  const hex = n.toString(16);
  return hex.length % 2 ? `0${hex}` : hex;
};

/** How far the API pages (its search window): from + size at most this. */
const API_WINDOW = 10_000;
/** Past the window, at most this many key numbers are asked about by name (200 reads of 100). */
const BY_NAME_MAX = 20_000;

/** How many keys of `collection` `address` holds. */
export const keysCount = (address: string, collection: string) =>
  collection
    ? api<number>(`/accounts/${address}/nfts/count?collections=${collection}`)
    : Promise.resolve(0);

/**
 * Nonces of the keys of `collection` that `address` holds. The API lists them
 * by the text of their identifier, not by age: …-0100 (key 256) comes before
 * …-02 (key 2). It refuses to page past 10,000, which anyone can reach by
 * sending a wallet dust vestings (red team RT1). Past the window any key may
 * be the one left out, an old one as much as a new one (sixth audit,
 * A6-KEY-03), so every key number up to `newestNonce` that the list did not
 * return is asked about by name, the newest first and at most BY_NAME_MAX of
 * them. `newestNonce` is a number or a way to read it, read only past the
 * window. Whatever is still left out shows as fewer keys listed than held
 * (KeyWindowNote).
 */
export const keysHeld = async (
  address: string,
  collection: string,
  newestNonce?: number | (() => Promise<number>)
): Promise<number[]> => {
  if (!collection) return [];
  const nonces = new Set<number>();
  let full = false;
  for (let from = 0; ; from += 100) {
    if (from + 100 > API_WINDOW) {
      full = true;
      break;
    }
    const page = await api<{ nonce: number }[]>(
      `/accounts/${address}/nfts?collections=${collection}&from=${from}&size=100&fields=nonce`
    );
    page.forEach((nft) => nonces.add(nft.nonce));
    if (page.length < 100) break;
  }
  if (full && newestNonce) {
    const newest =
      typeof newestNonce === 'function' ? await newestNonce() : newestNonce;
    const unlisted: number[] = [];
    for (
      let nonce = newest;
      nonce >= 1 && unlisted.length < BY_NAME_MAX;
      nonce--
    )
      if (!nonces.has(nonce)) unlisted.push(nonce);
    for (let at = 0; at < unlisted.length; at += 100) {
      const names = unlisted
        .slice(at, at + 100)
        .map((nonce) => `${collection}-${hexOf(nonce)}`);
      const held = await api<{ nonce: number }[]>(
        `/accounts/${address}/nfts?identifiers=${names.join(',')}&size=100&fields=nonce`
      );
      held.forEach((nft) => nonces.add(nft.nonce));
    }
  }
  return [...nonces].sort((a, b) => a - b);
};

/**
 * Who holds a key now, or null if it was burned (the API answers 404 for a
 * burned NFT). Any other failure is thrown, never read as "burned".
 */
export const keyHolder = async (
  collection: string,
  nonce: number
): Promise<string | null> => {
  const hex = nonce.toString(16);
  const padded = hex.length % 2 ? `0${hex}` : hex;
  try {
    const nft = await api<{ owner?: string }>(`/nfts/${collection}-${padded}`);
    return nft.owner ?? null;
  } catch (failure: any) {
    if (failure?.status === 404) return null;
    throw failure;
  }
};

/** Why a token cannot be paid to a wallet now. */
export type PayoutBlock = 'frozen' | 'paused';

/** Bit 0 of the first of an account's two ESDT property bytes (MetadataFrozen). */
const frozenIn = (properties: unknown): boolean => {
  if (typeof properties !== 'string' || !/^([0-9a-f]{4})?$/i.test(properties))
    throw new Error(`unexpected token properties: ${String(properties)}`);
  return properties !== '' && (parseInt(properties.slice(0, 2), 16) & 1) === 1;
};

/**
 * Whether the network would refuse to pay `token` to `wallet` now. A claim from
 * another shard than the contract's is booked first and refused at the wallet,
 * so its simulation passes and the payout and keys go back to the contract
 * (fifth audit, RT-1). Read fresh, right before signing. Any failed read is
 * thrown: it never means "fine".
 */
export const payoutBlock = async (
  wallet: string,
  token: string
): Promise<PayoutBlock | null> => {
  if (token === EGLD) return null;
  const [balance, info] = await Promise.all([
    freshGateway(`/address/${wallet}/esdt/${token}`),
    fresh(`/tokens/${token}`)
  ]);
  if (!balance.ok || !info.ok)
    throw new Error(`could not read ${token} for this wallet`);
  const [{ code, data }, { isPaused }] = await Promise.all([
    balance.json(),
    info.json()
  ]);
  if (code !== 'successful' || typeof isPaused !== 'boolean')
    throw new Error(`could not read ${token} for this wallet`);
  if (frozenIn(data?.tokenData?.properties)) return 'frozen';
  return isPaused ? 'paused' : null;
};

export interface HistoryEvent {
  kind: 'created' | 'claimed' | 'cancelled';
  txHash: string;
  timestamp: number;
  /** The caller: creator, claimer or canceller. */
  address: string;
  /** Claimed or refunded (for created: the total). */
  amount: bigint;
  /**
   * The contract booked it and the wallet refused what it paid, so it went
   * back to the contract. null: this could not be read.
   */
  refused: boolean | null;
}

const NAMES: Record<string, HistoryEvent['kind']> = {
  [Buffer.from('vestingCreated').toString('hex')]: 'created',
  [Buffer.from('vestingClaimed').toString('hex')]: 'claimed',
  [Buffer.from('vestingCancelled').toString('hex')]: 'cancelled'
};

/** The first nested BigUint in an event's data (amount, refund or total). */
const firstAmount = (dataHex: string): bigint => {
  const length = parseInt(dataHex.slice(0, 8), 16);
  if (!Number.isFinite(length) || length === 0) return 0n;
  return BigInt(`0x${dataHex.slice(8, 8 + length * 2)}`);
};

const toBech32 = (hex: string) => Address.newFromHex(hex).toBech32();

/** The endpoints that log a vesting's events, as the API names them. */
const HISTORY_ENDPOINTS = ['create', 'createBatch', 'claim', 'cancel'];

/**
 * The created, claimed and cancelled events of vesting `id`, oldest first. The
 * API filters by one topic, which matches it in any position: a small id also
 * matches every key moved one at a time (quantity 01). Asking per endpoint
 * leaves those out (they are logged as ESDT transfers), and each list is read
 * to its end.
 */
export const historyOf = async (id: number): Promise<HistoryEvent[]> => {
  const lists = await Promise.all(
    HISTORY_ENDPOINTS.map(async (endpoint) => {
      const found: any[] = [];
      for (let from = 0; from < API_WINDOW; from += 100) {
        const events =
          (await api<any[]>(
            `/events?address=${contractAddress}&identifier=${endpoint}&topics=${hexOf(id)}&from=${from}&size=100`
          )) ?? [];
        found.push(...events.filter((event) => event.identifier === endpoint));
        if (events.length < 100) break;
      }
      return found;
    })
  );
  const history: HistoryEvent[] = [];
  const tokenOf = new Map<HistoryEvent, string>();
  const seen = new Set<string>();
  for (const event of lists.flat()) {
    const topics: string[] = event.topics ?? [];
    const kind = NAMES[topics[0]];
    if (!kind || topics[1] !== hexOf(id)) continue;
    const txHash = String(event.txHash ?? '').split('-')[0];
    if (seen.has(`${kind}:${event.txHash}`)) continue;
    seen.add(`${kind}:${event.txHash}`);
    const data = Array.isArray(event.data) ? event.data[0] : event.data;
    const entry: HistoryEvent = {
      kind,
      txHash,
      timestamp: Number(event.timestamp ?? 0),
      address: toBech32(topics[2]),
      amount: data ? firstAmount(String(data)) : 0n,
      refused: false
    };
    tokenOf.set(entry, Buffer.from(topics[3] ?? '', 'hex').toString());
    history.push(entry);
  }
  // The logs say what was booked. Whether what it paid arrived is in the
  // transaction: its status, and for a failed one which token came back. A
  // failed claim can have paid every other vesting in it (fifth audit, RT-1).
  const paying = history.filter((event) => event.kind !== 'created');
  const failed = await failedAmong(paying.map((event) => event.txHash));
  for (const event of paying) {
    if (!failed) event.refused = null;
    else if (!failed.has(event.txHash)) event.refused = false;
    else {
      const tokens = failed.get(event.txHash);
      event.refused = tokens ? tokens.has(tokenOf.get(event)!) : null;
    }
  }
  return history.sort((a, b) => a.timestamp - b.timestamp);
};

/**
 * The failed ones among `hashes`, each with the tokens that came back (null
 * when that cannot be told). null for all when the statuses could not be read.
 */
const failedAmong = async (
  hashes: string[]
): Promise<Map<string, Set<string> | null> | null> => {
  const unique = [...new Set(hashes)];
  const failed = new Map<string, Set<string> | null>();
  try {
    for (let from = 0; from < unique.length; from += 50) {
      const part = unique.slice(from, from + 50);
      const list = await api<{ txHash: string; status: string }[]>(
        `/transactions?hashes=${part.join(',')}&fields=txHash,status&size=${part.length}`
      );
      for (const { txHash, status } of list)
        if (status === 'fail') failed.set(txHash, null);
    }
  } catch {
    return null;
  }
  for (const hash of failed.keys()) {
    try {
      const refusal = refusalIn(
        await api<any>(`/transactions/${hash}?withResults=true&withLogs=true`)
      );
      if (refusal)
        failed.set(hash, new Set(refusal.tokens.map(({ token }) => token)));
    } catch {
      // Stays null: this one is not known.
    }
  }
  return failed;
};

export interface TxOutcome {
  /**
   * 'missing': the network has not seen it for long enough to say it never
   * went through (set by whoever follows it; outcomeOf only flags `unknown`).
   */
  status: 'success' | 'fail' | 'invalid' | 'pending' | 'missing';
  /** Pending, and the API does not know the hash at all (yet). */
  unknown?: boolean;
  /**
   * Pending or missing: the API calls it failed, but shows nothing that says
   * the call itself failed (yet). It may have created or paid (nr 23).
   */
  unexplained?: boolean;
  /** The contract's or the protocol's reason, when it failed. */
  reason?: string;
  /**
   * It failed, yet the contract booked this: a transfer it then made was
   * refused at the other end and came back. The API calls such a transaction
   * `fail`, but it did not "not happen" (fifth audit, RT-1).
   */
  bounced?: BookedKind;
  /** For a claim or cancel: what came back, when the results show it. */
  refusal?: Refusal;
}

/** What the contract's own events say a transaction did. */
export type BookedKind = 'created' | 'claimed' | 'cancelled';

/** A token and the vestings of a transaction that were to pay it. */
export interface TokenVestings {
  token: string;
  ids: number[];
}

/**
 * What a failed claim or cancel really did, from the transfers that came back:
 * never assumed from which contract version ran it. With one transfer for
 * everything (version 3) every token and the returned keys come back together;
 * with one per token and one for the keys (version 4), only what was refused.
 */
export interface Refusal {
  /** Refused at the wallet: the contract holds these. */
  tokens: TokenVestings[];
  /** Came back with them: the contract held these, the owners may have moved them. */
  keys: { collection: string; nonce: number }[];
  /** Booked and not among what came back: these reached the wallet. */
  paid: TokenVestings[];
}

const BOOKED: Record<string, BookedKind> = {
  vestingCreated: 'created',
  vestingClaimed: 'claimed',
  vestingCancelled: 'cancelled'
};

const eventsOf = (tx: any): any[] => [
  ...(tx.logs?.events ?? []),
  ...(tx.results ?? []).flatMap((result: any) => result.logs?.events ?? [])
];

const topicName = (event: any) => {
  try {
    return atob(event.topics?.[0] ?? '');
  } catch {
    return '';
  }
};

/** What the contract booked in a transaction that failed, if anything. */
const bookedIn = (tx: any): BookedKind | undefined => {
  for (const event of eventsOf(tx)) {
    if (event.address !== contractAddress) continue;
    const kind = BOOKED[topicName(event)];
    if (kind) return kind;
  }
  return undefined;
};

const hasError = (part: any): boolean =>
  (part.logs?.events ?? []).some(
    (event: any) => event.identifier === 'signalError'
  );

/**
 * Whether the answer shows that the call itself failed: its error in its own
 * logs, or sent back with what it carried. Across shards the API can say `fail`
 * before it has the results' logs, and an error on a transfer the contract sent
 * says the opposite: the contract had already booked the call (eighth audit,
 * nr 23).
 */
const callFailedIn = (tx: any): boolean =>
  hasError(tx) ||
  (tx.results ?? []).some((result: any) =>
    result.returnMessage
      ? result.receiver !== contractAddress
      : result.sender !== contractAddress && hasError(result)
  );

const idFrom = (raw: string) => {
  let value = 0;
  for (const char of raw) value = value * 256 + char.charCodeAt(0);
  return value;
};

const TRANSFERS = new Set([
  'ESDTTransfer',
  'ESDTNFTTransfer',
  'MultiESDTNFTTransfer'
]);

/**
 * What a failed claim or cancel paid and what came back. A result carrying a
 * return message and addressed to the contract is a transfer refused at the
 * other end; its log lists (token, nonce, amount) three at a time and then the
 * receiver. Undefined when the results show nothing that came back: then
 * nothing can be said of what was paid.
 */
const refusalIn = (tx: any): Refusal | undefined => {
  const back = new Set<string>();
  const keys: Refusal['keys'] = [];
  for (const result of tx.results ?? []) {
    if (!result.returnMessage || result.receiver !== contractAddress) continue;
    for (const event of result.logs?.events ?? []) {
      if (!TRANSFERS.has(event.identifier)) continue;
      const topics: string[] = event.topics ?? [];
      for (let at = 0; at + 3 < topics.length; at += 3) {
        const token = atob(topics[at] ?? '');
        const nonce = idFrom(atob(topics[at + 1] ?? ''));
        if (nonce === 0) back.add(token);
        else keys.push({ collection: token, nonce });
      }
    }
  }
  if (back.size === 0 && keys.length === 0) return undefined;
  const booked = new Map<string, Set<number>>();
  for (const event of eventsOf(tx)) {
    if (event.address !== contractAddress) continue;
    const kind = BOOKED[topicName(event)];
    if (kind !== 'claimed' && kind !== 'cancelled') continue;
    const [, id, , token] = (event.topics as string[]).map((topic) =>
      atob(topic ?? '')
    );
    if (!booked.has(token)) booked.set(token, new Set());
    booked.get(token)!.add(idFrom(id));
  }
  const vestingsOf = (token: string): TokenVestings => ({
    token,
    ids: [...(booked.get(token) ?? [])].sort((a, b) => a - b)
  });
  return {
    tokens: [...back].map(vestingsOf),
    keys,
    paid: [...booked.keys()].filter((t) => !back.has(t)).map(vestingsOf)
  };
};

/** Where a sent transaction stands, read fresh (not cached). */
export const outcomeOf = async (hash: string): Promise<TxOutcome> => {
  const response = await fresh(
    `/transactions/${hash}?withResults=true&withLogs=true`
  );
  if (!response.ok)
    return { status: 'pending', unknown: response.status === 404 };
  const tx = await response.json();
  if (tx.status === 'pending' || tx.pendingResults)
    return { status: 'pending' };
  if (tx.status === 'success') return { status: 'success' };
  const signal = eventsOf(tx).find(
    (event: any) => event.identifier === 'signalError'
  );
  const reason =
    (signal?.topics?.[1] && atob(signal.topics[1])) ||
    (tx.results ?? [])
      .map((result: any) => result.returnMessage)
      .find(Boolean) ||
    tx.status;
  if (tx.status === 'invalid') return { status: 'invalid', reason };
  const bounced = bookedIn(tx);
  if (!bounced && !callFailedIn(tx))
    return { status: 'pending', unexplained: true };
  const refusal =
    bounced === 'claimed' || bounced === 'cancelled'
      ? refusalIn(tx)
      : undefined;
  return {
    status: 'fail',
    reason,
    ...(bounced ? { bounced } : {}),
    ...(refusal ? { refusal } : {})
  };
};

/** A claim or cancel of this wallet that the contract booked and the wallet refused. */
export interface RefusedPayout {
  txHash: string;
  timestamp: number;
  kind: 'claimed' | 'cancelled';
  /** The tokens that came back, with their vestings. */
  tokens: TokenVestings[];
  /** Keys that came back. held: at the contract now; null: could not be read. */
  keys: { collection: string; nonce: number; held: boolean | null }[];
  /** Every vesting it was for: all that is known if the results show nothing. */
  ids: number[];
}

/**
 * The newest refused payouts of `wallet`. Its tokens never came and a key may
 * have gone with them or been burned, so nothing in My vestings shows them, and
 * only this read still can. Only what the wallet sent is read (`sender`): the
 * account's list also holds what others send it, and a failed transfer that
 * names claim would be listed with the claims (eighth audit, open point 3).
 * Failures the contract never booked are skipped and the next page is read, up
 * to REFUSED_PAGES pages. Where a key that came back is now is read too: the
 * owners may have returned it.
 */
export const REFUSED_PAGES = 8;

export const refusedPayouts = async (
  wallet: string
): Promise<RefusedPayout[]> => {
  const size = 25;
  const list: any[] = [];
  // A failure that lands between two reads moves the pages by one: what ended
  // one page starts the next. Each transaction is kept once.
  const seen = new Set<string>();
  for (let page = 0; page < REFUSED_PAGES; page++) {
    const path = `/accounts/${wallet}/transactions?sender=${wallet}&function=claim,cancel&status=fail&size=${size}&from=${page * size}&withScResults=true&withLogs=true`;
    // A later page is never older than the one before it: taken from the cache,
    // it would miss what a new failure has pushed onto it since.
    if (page > 0)
      window.dispatchEvent(
        new CustomEvent('mvxvest:stale', { detail: [path] })
      );
    const batch = await api<any[]>(path);
    for (const tx of batch) {
      if (tx?.sender !== wallet || seen.has(tx.txHash)) continue;
      seen.add(tx.txHash);
      list.push(tx);
    }
    const booked = list.filter((tx) => {
      const kind = bookedIn(tx);
      return kind === 'claimed' || kind === 'cancelled';
    }).length;
    if (batch.length < size || booked >= size) break;
  }
  const refused: RefusedPayout[] = [];
  for (const tx of list) {
    const kind = bookedIn(tx);
    if (kind !== 'claimed' && kind !== 'cancelled') continue;
    const ids = new Set<number>();
    for (const event of eventsOf(tx)) {
      if (event.address !== contractAddress || !BOOKED[topicName(event)])
        continue;
      ids.add(idFrom(atob(event.topics?.[1] ?? '')));
    }
    const refusal = refusalIn(tx);
    refused.push({
      txHash: tx.txHash,
      timestamp: Number(tx.timestamp ?? 0),
      kind,
      tokens: refusal?.tokens ?? [],
      keys: await Promise.all(
        (refusal?.keys ?? []).map(async ({ collection, nonce }) => ({
          collection,
          nonce,
          held: await keyHolder(collection, nonce).then(
            (holder) => holder === contractAddress,
            () => null
          )
        }))
      ),
      ids: [...ids].sort((a, b) => a - b)
    });
  }
  return refused;
};

/** What finished claims and cancels paid their caller, for one token. */
export interface Payout {
  token: string;
  /** Paid by claims. */
  claimed: bigint;
  /** Paid back by cancels: the part not vested at the cancel. */
  refunded: bigint;
  /**
   * Vested at a cancel: the beneficiary's, claimed or not (CancelledEvent.vested
   * counts what was claimed before the cancel too). What is still claimable
   * needs the vesting's own read (`cancelledIds`).
   */
  vestedAtCancel: bigint;
  /** The vestings these transactions cancelled. */
  cancelledIds: number[];
}

const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** The nested BigUints of an event's data, in order (4-byte length, then bytes). */
const nestedAmounts = (data: Uint8Array): bigint[] => {
  const amounts: bigint[] = [];
  let at = 0;
  while (at + 4 <= data.length) {
    const length =
      ((data[at] << 24) |
        (data[at + 1] << 16) |
        (data[at + 2] << 8) |
        data[at + 3]) >>>
      0;
    at += 4;
    if (at + length > data.length) break;
    let value = 0n;
    for (const byte of data.slice(at, at + length))
      value = (value << 8n) | BigInt(byte);
    amounts.push(value);
    at += length;
  }
  return amounts;
};

/**
 * What a set of finished transactions paid out, per token, from mvxvest's own
 * vestingClaimed and vestingCancelled events. Only events logged by the
 * contract count, each vesting once per transaction, and with `caller` only
 * those whose caller topic is that address (the one that was paid).
 */
export const payoutsOf = async (
  hashes: string[],
  caller?: string
): Promise<Payout[]> => {
  const callerKey = caller
    ? String.fromCharCode(...Address.newFromBech32(caller).getPublicKey())
    : undefined;
  const byToken = new Map<string, Payout>();
  const seen = new Set<string>();
  for (const hash of hashes) {
    const response = await fresh(
      `/transactions/${hash}?withLogs=true&withResults=true`
    );
    if (!response.ok) throw new Error(`transaction ${hash} not readable`);
    const tx = await response.json();
    // Booked and then refused at the wallet: the events alone read like a claim
    // that paid. Only a token that did not come back was paid, and a failure
    // whose results do not say which pays nothing here (fifth audit, RT-1).
    if (tx.status === 'invalid') continue;
    const refusal = tx.status === 'fail' ? refusalIn(tx) : undefined;
    if (tx.status === 'fail' && !refusal) continue;
    const cameBack = new Set(refusal?.tokens.map(({ token }) => token));
    for (const event of eventsOf(tx)) {
      if (event.address !== contractAddress) continue;
      const [name, id, paid, token] = (event.topics ?? []).map(
        (topic: string) => atob(topic)
      );
      if (name !== 'vestingClaimed' && name !== 'vestingCancelled') continue;
      if (id === undefined || !token || typeof event.data !== 'string')
        continue;
      if (callerKey !== undefined && paid !== callerKey) continue;
      if (cameBack.has(token)) continue;
      const key = `${hash}:${name}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const [first = 0n, second = 0n] = nestedAmounts(bytesOf(event.data));
      const payout: Payout = byToken.get(token) ?? {
        token,
        claimed: 0n,
        refunded: 0n,
        vestedAtCancel: 0n,
        cancelledIds: []
      };
      if (name === 'vestingClaimed') payout.claimed += first;
      else {
        payout.refunded += first;
        payout.vestedAtCancel += second;
        payout.cancelledIds.push(idFrom(id));
      }
      byToken.set(token, payout);
    }
  }
  return [...byToken.values()];
};

/** Ids of the vestings a transaction created, from its vestingCreated events. */
export const createdIdsOf = async (hash: string): Promise<number[]> => {
  const response = await fresh(
    `/transactions/${hash}?withLogs=true&withResults=true`
  );
  if (!response.ok) return [];
  const tx = await response.json();
  const events = [
    ...(tx.logs?.events ?? []),
    ...(tx.results ?? []).flatMap((result: any) => result.logs?.events ?? [])
  ];
  const ids = new Set<number>();
  for (const event of events) {
    const [name, id] = (event.topics ?? []).map((topic: string) => atob(topic));
    if (name !== 'vestingCreated' || id === undefined) continue;
    let value = 0;
    for (const char of id) value = value * 256 + char.charCodeAt(0);
    ids.add(value);
  }
  return [...ids].sort((a, b) => a - b);
};
