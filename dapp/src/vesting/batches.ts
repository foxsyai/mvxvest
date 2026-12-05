// Splitting many vestings into transactions. The network allows about 100
// built-in calls per transaction (NFT mints and transfers): a vesting needs two,
// three when cancelable, so at most 50 or 33 fit (measured on devnet; the
// contract's getLimits reports both). Gas is checked again at signing time by
// simulating each transaction.

export interface Limits {
  maxBatch: number;
  maxBatchCancelable: number;
  maxTranches: number;
  maxLabelLen: number;
  maxHorizon: number;
  maxPage: number;
}

/** The contract's limits, used until getLimits has answered. */
// Used only when the contract's own limits cannot be read: version 2's,
// which version 1 accepts too (it allowed 50 and 33).
export const DEFAULT_LIMITS: Limits = {
  maxBatch: 49,
  maxBatchCancelable: 32,
  maxTranches: 120,
  maxLabelLen: 64,
  maxHorizon: 30 * 365 * 86_400,
  maxPage: 100
};

/** Gas one transaction should stay under (the network allows 600M). */
export const GAS_BUDGET = 500_000_000;

/**
 * About the gas one vesting costs in a batch, measured on devnet: 8.5M
 * cancelable or 5.7M not (linear, 279M for 33 and 284M for 50), plus what its
 * explicit tranches cost. That grows faster than the count (the list is
 * decoded, checked and stored whole): 0.42M each at 12 tranches (30 monthly
 * vestings of 12: 407M), 1.06M each at 120 (one `create` of 120: 132M). The
 * fit 0.3624M n + 0.005216M n^2 goes through both, with 15% on top; the
 * simulation at signing has the last word.
 */
export const gasPerVesting = (cancelable: boolean, tranches: number) =>
  (cancelable ? 8_500_000 : 5_700_000) +
  Math.ceil(1.15 * (362_400 * tranches + 5_216 * tranches * tranches));

/**
 * Gas for one plain `create` on version 4 that is not a vesting's own: the
 * measured whole (12,447,517 gas, devnet simulation of 5 Dec 2026, sixth
 * audit) less one plain vesting of gasPerVesting.
 */
const CREATE_BASE_GAS = 6_750_000;

/**
 * About the gas a creation of `count` vestings needs, from the measurements
 * above: within about a tenth of the devnet figures for one plain, one
 * cancelable, one of 120 tranches, 49 plain and 32 cancelable. Only a start:
 * the network's estimate sets the limit. Where it cannot (an EGLD creation
 * from another shard than the owner's, A6-PRO-02), its simulation does,
 * starting here.
 */
export const creationGas = (
  count: number,
  cancelable: boolean,
  tranches: number
): bigint =>
  BigInt(CREATE_BASE_GAS + count * gasPerVesting(cancelable, tranches));

/** Most vestings of this shape one transaction can carry. */
export const maxPerBatch = (
  cancelable: boolean,
  tranches: number,
  limits = DEFAULT_LIMITS
) =>
  Math.max(
    1,
    Math.min(
      cancelable ? limits.maxBatchCancelable : limits.maxBatch,
      Math.floor(GAS_BUDGET / gasPerVesting(cancelable, tranches))
    )
  );

/**
 * Splits `items` into batches of at most the contract's limit, and fewer when
 * each vesting carries many tranches (`tranches`), as even as possible: 120
 * cancelable vestings become 4 transactions of 30, not 33, 33, 33 and 21.
 */
export const splitIntoBatches = <T>(
  items: T[],
  cancelable: boolean,
  limits = DEFAULT_LIMITS,
  tranches = 0
): T[][] => {
  const max = maxPerBatch(cancelable, tranches, limits);
  if (items.length === 0) return [];
  const count = Math.ceil(items.length / max);
  const size = Math.ceil(items.length / count);
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    batches.push(items.slice(i, i + size));
  return batches;
};

/** At most this many keys go into one claim or cancel (each may be burned). */
export const MAX_KEYS_PER_CALL = 50;

export const splitKeys = <T>(keys: T[], size = MAX_KEYS_PER_CALL): T[][] => {
  const batches: T[][] = [];
  for (let i = 0; i < keys.length; i += size)
    batches.push(keys.slice(i, i + size));
  return batches;
};

/**
 * The claim keys of `vestings`, per transaction. Never two tokens in one: on
 * version 3 of the contract a claim's payout is one transfer, so a token the
 * wallet cannot receive takes every other token and key in that transaction back
 * to the contract with it, after the contract has booked them (fifth audit,
 * RT-1, proven on devnet). Version 4 pays each token apart; this costs it only a
 * transaction more. At most 50 keys of one token, as the spec states.
 */
export const claimBatches = (
  vestings: { token: string; claimNonce: number }[]
): number[][] => {
  const byToken = new Map<string, number[]>();
  for (const { token, claimNonce } of vestings)
    byToken.set(token, [...(byToken.get(token) ?? []), claimNonce]);
  return [...byToken.values()].flatMap((nonces) => splitKeys(nonces));
};
