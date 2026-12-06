// The vestings an address can act on: those whose claim key it holds, and
// those it created (with the cancel keys it still holds).

import type { Vesting } from 'vesting/client';
import { keysHeld } from './reads';
import { vesting } from './vesting';

const chunks = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, i * size + size)
  );

/**
 * Vestings whose claim key `address` holds. Each vesting mints exactly one
 * claim key, in order, so a key's nonce is its vesting's id: all are read in
 * one call per 100 and checked; any key that does not match is looked up on
 * its own.
 */
export const claimableVestings = async (
  address: string,
  claimCollection: string
): Promise<Vesting[]> => {
  // Each vesting mints one claim key, so the newest key's nonce is the count.
  const count = await vesting.vestingCount();
  const nonces = await keysHeld(address, claimCollection, count);
  const found: Vesting[] = [];
  const guessed = nonces.filter((nonce) => nonce <= count);
  // A key newer than the count read (cached for up to 2 minutes) is looked up
  // on its own rather than dropped.
  for (const nonce of nonces.filter((n) => n > count)) {
    const id = await vesting.vestingByClaimNonce(nonce);
    if (id) found.push(await vesting.vesting(id));
  }
  for (const part of chunks(guessed, 100)) {
    const list = await vesting.vestings(part);
    for (const [index, item] of list.entries()) {
      if (item.claimNonce === part[index]) found.push(item);
      else {
        const id = await vesting.vestingByClaimNonce(part[index]);
        if (id) found.push(await vesting.vesting(id));
      }
    }
  }
  return found.sort((a, b) => b.id - a.id);
};

/**
 * Vestings `address` created, newest first: the newest `limit` of `count`.
 */
export const createdVestings = async (
  address: string,
  limit = 500
): Promise<{ list: Vesting[]; count: number }> => {
  const count = await vesting.countByCreator(address);
  const ids: number[] = [];
  // The newest `limit`: the index is oldest first.
  for (let from = Math.max(0, count - limit); from < count; from += 100) {
    ids.push(...(await vesting.idsByCreator(address, from, 100)));
  }
  const list: Vesting[] = [];
  for (const part of chunks(ids, 100))
    list.push(...(await vesting.vestings(part)));
  return { list: list.sort((a, b) => b.id - a.id), count };
};

/**
 * The newest cancel key's nonce, 0 when none was minted. A cancel key is
 * minted only for a cancelable vesting, so cancel nonces run behind vesting
 * ids (review of PR #20). getVestingByCancelNonce is set at every mint and
 * kept after a burn, so the nonces it knows are exactly 1 to the newest: a
 * binary search up to `upTo` (the vesting count, which no cancel nonce
 * passes) finds it in about log2(upTo) reads.
 */
export const newestCancelNonce = async (upTo: number): Promise<number> => {
  let minted = 0;
  let never = upTo + 1;
  while (never - minted > 1) {
    const middle = minted + Math.floor((never - minted) / 2);
    if (await vesting.vestingByCancelNonce(middle)) minted = middle;
    else never = middle;
  }
  return minted;
};

/**
 * Vestings whose cancel key `address` holds although it did not create them
 * (a key sent on to a treasury, a multisig, a new owner), newest first: each
 * cancel key held that is not one of `known` is looked up by its nonce, the
 * newest `limit` of them (one read each; the page lists more on request and
 * says how many it holds, sixth audit A6-KEY-04). `newestNonce` lets the read
 * of the keys get past the API's window (keysHeld).
 */
export const cancelKeysOfOthers = async (
  address: string,
  cancelCollection: string,
  known: Vesting[],
  limit = 100,
  newestNonce?: number | (() => Promise<number>)
): Promise<Vesting[]> => {
  const mine = new Set(known.map((v) => v.cancelNonce));
  const others = (await keysHeld(address, cancelCollection, newestNonce))
    .filter((nonce) => !mine.has(nonce))
    .slice(-limit);
  const ids: number[] = [];
  for (const nonce of others) {
    const id = await vesting.vestingByCancelNonce(nonce);
    if (id) ids.push(id);
  }
  const list: Vesting[] = [];
  for (const part of chunks(ids, 100))
    list.push(...(await vesting.vestings(part)));
  return list.sort((a, b) => b.id - a.id);
};

/** Every vesting of a token (at most `limit`), newest first. */
export const tokenVestings = async (
  token: string,
  limit = 2_000
): Promise<{ list: Vesting[]; count: number }> => {
  const count = await vesting.countByToken(token);
  const ids: number[] = [];
  for (let from = Math.max(0, count - limit); from < count; from += 100) {
    ids.push(...(await vesting.idsByToken(token, from, 100)));
  }
  const list: Vesting[] = [];
  for (const part of chunks(ids, 100))
    list.push(...(await vesting.vestings(part)));
  return { list: list.sort((a, b) => b.id - a.id), count };
};

/**
 * What the holders of cancel keys can still pull back from the vestings of a
 * token older than the newest `listed` that the Token page shows: a lock can
 * be buried under newer vestings, so this one figure is read further (sixth
 * audit, A6-KEY-01). Each 100 vestings take two reads (measured on devnet on
 * 5 Dec 2026: about 0.12 s each, 38 KB together), so at most `limit` vestings
 * are read in all; `unread` is how many of the oldest were left out. It stops
 * reading once `stopped` says the page is gone.
 */
export const olderPullable = async (
  token: string,
  count: number,
  listed: number,
  limit = 10_000,
  stopped: () => boolean = () => false
): Promise<{ pullable: bigint; unread: number }> => {
  const end = Math.max(0, count - listed);
  const start = Math.max(0, Math.min(end, count - limit));
  let pullable = 0n;
  for (let from = start; from < end; from += 100) {
    if (stopped()) throw new Error('no longer shown');
    const ids = await vesting.idsByToken(
      token,
      from,
      Math.min(100, end - from)
    );
    for (const v of await vesting.vestings(ids))
      if (v.cancelable && v.cancelledAt === 0) pullable += v.total - v.vested;
  }
  return { pullable, unread: start };
};
