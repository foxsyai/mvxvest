// Sending transactions the wallet signs. Two steps, so the page can show what
// will happen before anything is signed:
//
// 1. prepare(): the nonce from the network (a stale one made transactions
//    vanish on mvxsafe), the guardian of a guarded account, and a gas limit
//    from the network's own simulation. A transaction the contract would refuse
//    fails here, with the contract's reason, before the wallet is opened; a
//    simulation that could not run is thrown, never called a refusal.
// 2. send(): one wallet prompt for all of them; the wallet's answer is posted
//    only if it is the transactions asked; sent in nonce order, tracked.
//
// Gas: the simulation's figure times 1.2, at most 600M. A limit far above what
// is used is charged in full ("too much gas provided"), as devnet showed.
// Where the estimate cannot follow a transaction ("nil vm output"), the
// network's simulation runs instead, from a measured budget (fitBySimulation).

import {
  Address,
  Transaction,
  TransactionComputer
} from '@multiversx/sdk-core';
import { getAccount } from '@multiversx/sdk-dapp/out/methods/account/getAccount';
import { setAccountNonce } from '@multiversx/sdk-dapp/out/store/actions/account/accountActions';
import { getAccountProvider, TransactionManager } from 'lib';
import { lostSend } from './missing';
import { api, forget, networkProvider } from './network';

export const MAX_GAS = 600_000_000n;
const GUARDED_EXTRA_GAS = 50_000n;

export interface Prepared {
  transactions: Transaction[];
  /** Per transaction: null when the simulation passed, else why it would fail. */
  problems: (string | null)[];
}

/**
 * The guardian of a guarded account, or '' for none. A read that failed never
 * means "not guarded": the network would then refuse to simulate a guarded
 * account's valid transaction, and that would read as a refusal of it (fifth
 * audit, VSD-04). The wallet session knows its own guardian; otherwise the
 * failure is thrown, for the page to offer to check again.
 */
const guardianOf = async (address: string): Promise<string> => {
  try {
    const account = await api<{
      isGuarded?: boolean;
      activeGuardianAddress?: string;
    }>(`/accounts/${address}?withGuardianInfo=true`);
    return account?.isGuarded ? (account.activeGuardianAddress ?? '') : '';
  } catch (failure) {
    const session = getAccount();
    if (
      session.address === address &&
      session.isGuarded &&
      session.activeGuardianAddress
    )
      return session.activeGuardianAddress;
    throw new Error(
      `could not read whether this wallet is guarded (${String((failure as any)?.message ?? failure).slice(0, 120)}): check again`
    );
  }
};

/** The contract's words from a failed simulation, without the transport noise. */
const simulationReason = (failure: unknown) => {
  const message = String(
    (failure as any)?.message ?? failure ?? 'the simulation failed'
  );
  const match = /(?:user error|execution failed)[:\s]*(.*)$/i.exec(message);
  return (match?.[1] || message).replace(/^["\s]+|["\s]+$/g, '').slice(0, 300);
};

const messageOf = (failure: unknown) =>
  String((failure as any)?.message ?? failure ?? '');

/**
 * The simulation did not run, so it says nothing about the transaction: a rate
 * limit, a server error, no answer, or the account's nonce moving under it
 * (fifth audit, VSD-09). Only what is known to be that: anything else, and
 * whatever a contract says in any words, stays a refusal. network.ts's
 * isTransient asks the opposite question and would call a refusal by the
 * protocol ("not allowed to bypass guardian") temporary.
 */
const didNotRun = (failure: unknown) => {
  const message = messageOf(failure);
  return (
    !/execution failed|user error/i.test(message) &&
    /\b(429|50[0-4])\b|too many requests|timeout|timed out|network error|failed to fetch|socket hang up|econn|aborted|\bnonce\b/i.test(
      message
    )
  );
};

const NONCE_WORDS = /\bnonce\b/i;
const SIMULATION_TRIES = 3;

/** The simulation kept not running. Thrown: TxPanel then offers Check again. */
class SimulationDidNotRun extends Error {}

const couldNotCheck = (failure: unknown) => {
  const inner = /\[([^[\]]*)\]\s*$/.exec(messageOf(failure))?.[1];
  return new SimulationDidNotRun(
    `the network could not check this right now (${(inner || messageOf(failure)).slice(0, 120)}). Nothing was sent: check again`
  );
};

/**
 * The cost estimate could not follow a result of the transaction into another
 * shard, so it says nothing about it. An EGLD creation pays the contract's
 * share to its owner, in another shard, as a plain transfer; no VM runs for
 * that there. The gateway hands back the node's "nil vm output" as its
 * whole answer (sixth audit, A6-PRO-02). The contract itself ran: a refusal of
 * its own comes back in its words, from any shard (devnet, 5 Dec 2026: "user
 * error: payment must equal the vested total plus the fee"). Only these words;
 * anything else stays a refusal.
 */
const estimateCouldNotFollow = (failure: unknown) =>
  /\bnil vm output\b/i.test(messageOf(failure));

/**
 * Where the search starts when a transaction carries no measured budget: one
 * plain `create` on version 4 (12,447,517 gas, devnet simulation of 5 Dec
 * 2026, sixth audit).
 */
const MEASURED_CREATE_GAS = 12_450_000n;
/** The least gas the network accepts for any transaction. */
const MIN_GAS = 50_000n;
/** Most simulations one transaction may take (two or three, as a rule). */
const SEARCH_PROBES = 16;

type Run = { ok: true } | { ok: false; reason: string };

/**
 * Whether the network's simulation runs `transaction` with `gasLimit` gas.
 * In one shard it answers one result; across shards one for each: both
 * must succeed. An answer without a status is thrown: it never means yes.
 */
const runsWith = async (
  transaction: Transaction,
  gasLimit: bigint
): Promise<Run> => {
  const probe = Transaction.newFromPlainObject(transaction.toPlainObject());
  probe.gasLimit = gasLimit;
  // Not checked (checkSignature=false); filled as sdk-core fills them for
  // the estimate.
  if (!probe.signature.length) probe.signature = new Uint8Array(64);
  if (!probe.guardian.isEmpty() && !probe.guardianSignature.length)
    probe.guardianSignature = new Uint8Array(64);
  const answer: any = await networkProvider.simulateTransaction(probe);
  const raw = answer?.raw ?? {};
  const parts: any[] =
    typeof raw.status === 'string'
      ? [raw]
      : [raw.senderShard, raw.receiverShard].filter(Boolean);
  if (
    parts.length === 0 ||
    parts.some((part) => typeof part?.status !== 'string')
  )
    throw new SimulationDidNotRun(
      'the network could not check this right now (its simulation gave no result). Nothing was sent: check again'
    );
  const failed = parts.find((part) => part.status !== 'success');
  return failed
    ? {
        ok: false,
        reason: String(failed.failReason || failed.status).slice(0, 300)
      }
    : { ok: true };
};

/**
 * The gas limit for a transaction the estimate cannot follow, from the
 * network's simulation, run first with `start` (the site's own measurement).
 * - It runs: a quarter less each time, until a budget does not.
 * - It fails: a quarter more, then the cap; what fails even at `cap` is
 *   refused, in the network's words (the simulation says "user error" for a
 *   refusal and for gas that runs out alike). Otherwise the gap between what
 *   failed and what ran is halved until they are a quarter apart.
 * The need lies between the last budget that failed and the one that ran,
 * so the limit, a fifth above the one that ran, is at least 1.2 and at most
 * about 1.5 times the need. Usually two runs; a refusal takes three.
 */
const fitBySimulation = async (
  start: bigint,
  cap: bigint,
  runs: (budget: bigint) => Promise<Run>
): Promise<{ limit: bigint } | { refused: string }> => {
  let ran: bigint | undefined;
  let failed: bigint | undefined;
  let reason = '';
  let probes = 0;
  const run = async (budget: bigint) => {
    probes++;
    const outcome = await runs(budget);
    if (outcome.ok) ran = budget;
    else {
      failed = budget;
      reason = outcome.reason;
    }
    return outcome.ok;
  };
  let budget = start < MIN_GAS ? MIN_GAS : start > cap ? cap : start;
  if (await run(budget)) {
    while (failed === undefined && probes < SEARCH_PROBES) {
      budget = (budget * 4n) / 5n;
      if (budget < MIN_GAS) break;
      await run(budget);
    }
  } else {
    if (budget < cap) {
      budget = (budget * 5n) / 4n;
      await run(budget > cap ? cap : budget);
    }
    if (ran === undefined && failed! < cap) await run(cap);
    if (ran === undefined)
      return {
        refused: `the network's simulation does not run it, even with ${cap.toLocaleString('en-US')} gas (${reason || 'no reason given'})`
      };
    while (ran * 4n > failed! * 5n && probes < SEARCH_PROBES)
      await run((ran + failed!) / 2n);
  }
  const limit = (ran! * 6n) / 5n;
  return { limit: limit > cap ? cap : limit };
};

/**
 * Nonces, guardian and gas for `transactions`, each checked by the network's
 * simulation. `firstNonce` overrides the account's nonce when transactions of
 * this sender are still pending (a resend of the rest of a batch).
 */
export const prepare = async (
  sender: string,
  transactions: Transaction[],
  firstNonce?: bigint
): Promise<Prepared> => {
  const readNonce = async () =>
    BigInt(
      (await networkProvider.getAccount(Address.newFromBech32(sender))).nonce
    );
  let accountNonce = await readNonce();
  const lost = await lostSend(sender, accountNonce);
  if (lost?.missing) {
    throw new Error(
      `transaction ${lost.hash.slice(0, 10)}… was not seen on the network. Your wallet session still counts it: anything signed now would wait behind it. Disconnect and connect your wallet again, then check again`
    );
  }
  if (lost) {
    throw new Error(
      `transaction ${lost.hash.slice(0, 10)}… is not seen on the network yet: anything signed now would wait behind it. Wait a minute, then check again`
    );
  }
  const guardian = await guardianOf(sender);
  // The guardian's extra gas must fit too: the network refuses any limit
  // above 600M.
  const cap = guardian ? MAX_GAS - GUARDED_EXTRA_GAS : MAX_GAS;
  const computer = new TransactionComputer();
  const problems: (string | null)[] = [];

  /** The network's answer, asked again while the simulation did not run. */
  const ask = async <T>(
    transaction: Transaction,
    question: () => Promise<T>
  ): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await question();
      } catch (failure) {
        if (!didNotRun(failure)) throw failure;
        if (attempt >= SIMULATION_TRIES) throw couldNotCheck(failure);
        // The API counts requests per second: 0.4 then 0.8 s is enough.
        await wait(400 * 2 ** (attempt - 1));
        if (NONCE_WORDS.test(messageOf(failure))) {
          accountNonce = await readNonce();
          transaction.nonce = accountNonce;
        }
      }
    }
  };
  const simulate = (transaction: Transaction) =>
    ask(transaction, async () =>
      BigInt(
        (await networkProvider.estimateTransactionCost(transaction)).gasLimit
      )
    );

  for (const transaction of transactions) {
    // What the builder measured, where the estimate cannot say (A6-PRO-02).
    const measured = transaction.gasLimit;
    // Simulated one by one with the account's nonce: each transaction of a
    // batch stands on its own.
    transaction.nonce = accountNonce;
    transaction.gasLimit = MAX_GAS;
    // A guarded account's transaction must name its guardian before it is
    // simulated too: the network refuses to even check one that does not
    // ("not allowed to bypass guardian", Sebastian's mainnet test).
    if (guardian)
      computer.applyGuardian(transaction, Address.newFromBech32(guardian));
    try {
      const cost = await simulate(transaction);
      if (cost > cap) {
        transaction.gasLimit = cap;
        problems.push(
          `it needs ${cost.toLocaleString('en-US')} gas, more than one transaction may carry: send fewer vestings at once`
        );
      } else {
        const fitted = (cost * 12n) / 10n;
        transaction.gasLimit = fitted > cap ? cap : fitted;
        problems.push(null);
      }
    } catch (failure) {
      if (failure instanceof SimulationDidNotRun) throw failure;
      if (estimateCouldNotFollow(failure)) {
        try {
          const fit = await fitBySimulation(
            measured > 0n ? measured : MEASURED_CREATE_GAS,
            cap,
            (budget) => ask(transaction, () => runsWith(transaction, budget))
          );
          if ('limit' in fit) transaction.gasLimit = fit.limit;
          problems.push('limit' in fit ? null : fit.refused);
        } catch (refusal) {
          if (refusal instanceof SimulationDidNotRun) throw refusal;
          problems.push(simulationReason(refusal));
        }
      } else problems.push(simulationReason(failure));
    }
    if (guardian) transaction.gasLimit += GUARDED_EXTRA_GAS;
  }
  // Last, from the nonce as last read: it can move during the simulations.
  const startNonce =
    firstNonce !== undefined && firstNonce > accountNonce
      ? firstNonce
      : accountNonce;
  transactions.forEach((transaction, index) => {
    transaction.nonce = startNonce + BigInt(index);
  });
  return { transactions, problems };
};

export interface Sent {
  /** Hashes of the transactions the network accepted, in order. */
  hashes: string[];
  /**
   * When not every transaction was sent: the index of the first one that was
   * not (it and every later one did not reach the network), and why.
   */
  stopped?: { at: number; reason: string };
  /**
   * Hashes the network never confirmed receiving (every POST timed out or
   * failed on the server side): they may have gone through. They are followed
   * like the others, and nothing after them was sent.
   */
  unconfirmed?: string[];
  /** The nonce the next transaction of this sender should use. */
  nextNonce: bigint;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const reasonOf = (failure: unknown) =>
  String(
    (failure as any)?.response?.data?.message ??
      (failure as any)?.message ??
      failure ??
      'unknown error'
  ).slice(0, 200);

/**
 * Server errors as they arrive here: sdk-dapp's TransactionManager.send()
 * throws a plain string (the API's message, or axios' "Request failed with
 * status code 504"), so they are recognised by their words.
 */
const SERVER_ERROR =
  /status code 5\d\d|\b50[0-4]\b|internal server error|bad gateway|service unavailable|gateway time-?out/i;
const NO_ANSWER = /timeout|timed out|aborted|network|failed to fetch/i;

const retryable = (failure: unknown) =>
  /\b429\b|too many/i.test(reasonOf(failure)) ||
  SERVER_ERROR.test(reasonOf(failure)) ||
  NO_ANSWER.test(reasonOf(failure)) ||
  [429, 500, 502, 503, 504].includes((failure as any)?.response?.status);

/**
 * A failure after which the transaction may still have reached the network:
 * no answer at all (a timeout, a dropped connection) or a server error (the
 * request got past the proxy, which may have passed it on). A rate limit
 * (429) or any answer from the node about the transaction itself means it
 * was not taken.
 */
const mayHaveArrived = (failure: unknown) => {
  const status = (failure as any)?.response?.status;
  if (typeof status === 'number') return status >= 500;
  const reason = reasonOf(failure);
  return SERVER_ERROR.test(reason) || NO_ANSWER.test(reason);
};

/** The node refuses a nonce it has already used (executed). */
const nonceUsed = (failure: unknown) =>
  /lowerNonceInTx: true|nonce too low|lower nonce/i.test(reasonOf(failure));

/** The network's hash of a signed transaction (sdk-core 15: hex already). */
const hashOf = (transaction: Transaction): string => {
  const hash: unknown = new TransactionComputer().computeTransactionHash(
    transaction
  );
  return typeof hash === 'string'
    ? hash
    : Buffer.from(hash as Uint8Array).toString('hex');
};

/**
 * Sends one signed transaction, asking again on a refusal that may pass later
 * (rate limit, server error, timeout). The signed bytes, and so the hash, are
 * the same on every try, so:
 * - "already holds it" means sent;
 * - after a try that may have arrived, "nonce already used" means that try was
 *   executed (sdk-dapp gives up on a POST after 4 s; a round is 0.6 s);
 * - when every try may have arrived but none was confirmed, it is returned as
 *   unconfirmed, never as "not sent": signing it again could create it twice.
 */
const sendOne = async (
  manager: any,
  transaction: Transaction
): Promise<{ entry: any; unconfirmed?: boolean }> => {
  const local = {
    ...transaction.toPlainObject(),
    hash: hashOf(transaction),
    status: 'pending'
  };
  let maybeArrived = false;
  for (let attempt = 0; ; attempt++) {
    try {
      const sent = await manager.send([transaction]);
      const list = Array.isArray(sent) ? sent.flat() : [sent];
      return { entry: list[0]?.hash ? list[0] : local };
    } catch (failure) {
      if (/already|duplicat/i.test(reasonOf(failure))) return { entry: local };
      if (maybeArrived && nonceUsed(failure)) return { entry: local };
      maybeArrived ||= mayHaveArrived(failure);
      if (attempt >= 3 || !retryable(failure)) {
        if (maybeArrived) return { entry: local, unconfirmed: true };
        throw failure;
      }
      // The API counts requests per second: 0.4, 0.8 then 1.6 s is enough.
      await wait(400 * 2 ** attempt);
    }
  }
};

/**
 * A guardian may add this much gas to what was built, and no more (mvxsafe's
 * FIN-TXB-05): the network refunds nothing above ten times the gas a call uses,
 * so a raised limit is paid in full.
 */
export const GUARDIAN_GAS = 50_000n;

/**
 * The highest gas price sdk-dapp's own sign panel (a Ledger's, MetaMask's) can
 * offer: thirty times the minimum. A thousandfold price turned a signature's
 * 0.0001 EGLD into about 0.1 EGLD in mvxsafe's audit of the MetaMask change
 * (SNP-01), so a wallet's answer above what the panel offers is refused. The
 * panel prices Fast and Faster from the network's gas station through
 * sdk-dapp-utils' recommendGasPrice, whose only ceiling is MAX_GAS_PRICE =
 * MIN_GAS_PRICE * 30, a fixed 1,000,000,000 * 30: the network's minimum, not
 * the price built. On a busy network the panel's Fast for a claim is about
 * sixteen times the minimum, so the old ceiling of ten times the price built
 * refused the reader's own choice (seventh audit, A7-GAS-01).
 */
export const MAX_OFFERED_GAS_PRICE = 30n * 1_000_000_000n;

/**
 * The most a wallet may hand back for a transaction built at `built`: what the
 * panel can offer. Its Fast and Faster are never below a twentieth and a tenth
 * more than what was built, which passes the cap above only for a price built
 * over 27 times the minimum; every transaction here is built at the minimum
 * (sdk-core's default).
 */
const gasPriceCeiling = (built: bigint) => {
  const tenthMore = built + built / 10n;
  return tenthMore > MAX_OFFERED_GAS_PRICE ? tenthMore : MAX_OFFERED_GAS_PRICE;
};

/** What was built, read before the wallet signs; the nonces, after sdk-dapp set them. */
interface Built {
  gasLimits: bigint[];
  gasPrices: bigint[];
  nonces: bigint[];
}

/**
 * What a transaction asks, copied before the wallet sees it: a provider gets
 * the Transaction objects themselves, and one that changed them in place would
 * make its answer equal to them (eighth audit, open point 4). The nonce is
 * not here: sdk-dapp sets it inside the signing call (noncesSet).
 */
interface Asked {
  sender: string;
  receiver: string;
  value: bigint;
  data: Uint8Array;
  chainID: string;
}

const askedOf = (transaction: Transaction): Asked => ({
  sender: transaction.sender.toBech32(),
  receiver: transaction.receiver.toBech32(),
  value: BigInt(transaction.value),
  data: Uint8Array.from(transaction.data),
  chainID: String(transaction.chainID)
});

/**
 * The nonces the wallet is asked to sign. sdk-dapp sets each one inside the
 * signing call, on the objects it then hands to the wallet, so neither before
 * the call nor after it are they to be read there: the first value set is
 * sdk-dapp's (computeNonces), any later one the wallet's (eighth audit,
 * backlog). `done` leaves plain objects with sdk-dapp's nonces.
 */
const noncesSet = (transactions: Transaction[]) => {
  const first: (bigint | undefined)[] = transactions.map(() => undefined);
  const built = transactions.map(({ nonce }) => BigInt(nonce));
  const nonces = () => built.map((nonce, index) => first[index] ?? nonce);
  transactions.forEach((transaction, index) => {
    let now = transaction.nonce;
    Object.defineProperty(transaction, 'nonce', {
      configurable: true,
      enumerable: true,
      get: () => now,
      set: (value: bigint) => {
        first[index] ??= BigInt(value);
        now = value;
      }
    });
  });
  return {
    nonces,
    // An object the wallet froze, or whose nonce it locked, keeps what it has:
    // none of them is read again, and a throw here would hide the wallet's
    // answer and keep sdk-dapp's stored nonce where that answer moved it (the
    // review of the follow-up).
    done: () =>
      nonces().forEach((value, index) => {
        try {
          Object.defineProperty(transactions[index], 'nonce', {
            configurable: true,
            enumerable: true,
            writable: true,
            value
          });
        } catch {
          // left as the wallet left it
        }
      })
  };
};

/**
 * The wallet's answer, copied when it comes: it is checked and then posted one
 * by one, while the wallet still holds its own objects. Null for one that
 * cannot be read.
 */
const copied = (answer: unknown[]): (Transaction | null)[] =>
  answer.map((transaction) => {
    try {
      return Transaction.newFromPlainObject(
        (transaction as Transaction).toPlainObject()
      );
    } catch {
      return null;
    }
  });

/**
 * What the wallet's answer changed in what was asked, in words; null when
 * nothing. A wallet signs: it adds the signature, may set the version and
 * options a Ledger signs with and the guardian with its signature. Who sends,
 * to whom, how much, what it does and on which chain it may not change, nor
 * how many there are or their order: an answer that is not the wallet's could
 * otherwise be posted and reported as what was reviewed (sixth audit,
 * A6-SGN-03). Nor the nonce sdk-dapp set before the wallet saw it: one moved
 * ahead waits in the pool and runs later, when the gap fills (mvxsafe's
 * SNP-02). The gas limit may go up by a guardian's GUARDIAN_GAS and never down
 * (a transaction with less runs out); the gas price may go up to what
 * sdk-dapp's panel can offer (gasPriceCeiling). MetaMask's answer comes
 * through the Snap's page, another site's, which made these worth pinning.
 */
const answerProblem = (asked: Asked[], answer: unknown[], built: Built) => {
  if (answer.length !== asked.length)
    return `${answer.length} transaction${answer.length === 1 ? '' : 's'} where ${asked.length} ${asked.length === 1 ? 'was' : 'were'} asked`;
  for (const [index, mine] of asked.entries()) {
    const which =
      asked.length === 1 ? 'the transaction' : `transaction ${index + 1}`;
    const theirs = answer[index] as Transaction;
    let changed: string | null;
    try {
      const other = (what: string) =>
        `${which} with ${what} than the one shown`;
      const gasLimit = BigInt(theirs.gasLimit);
      changed =
        theirs.sender.toBech32() !== mine.sender
          ? other('another sender')
          : theirs.receiver.toBech32() !== mine.receiver
            ? other('another receiver')
            : BigInt(theirs.value) !== mine.value
              ? other('another amount')
              : Buffer.compare(
                    Buffer.from(theirs.data),
                    Buffer.from(mine.data)
                  ) !== 0
                ? other('other data')
                : String(theirs.chainID) !== mine.chainID
                  ? other('another chain')
                  : BigInt(theirs.nonce) !== built.nonces[index]
                    ? `${which} at another nonce than the one asked`
                    : gasLimit < built.gasLimits[index]
                      ? `${which} with a lower gas limit than the one built`
                      : gasLimit > built.gasLimits[index] + GUARDIAN_GAS
                        ? `${which} with a gas limit raised by more than a guardian's ${GUARDIAN_GAS.toLocaleString('en-US')}`
                        : BigInt(theirs.gasPrice) >
                            gasPriceCeiling(built.gasPrices[index])
                          ? `${which} with a gas price above the highest a wallet offers`
                          : null;
    } catch {
      return `${which} in a form that cannot be read`;
    }
    if (changed) return changed;
  }
  return null;
};

/**
 * One wallet prompt for every transaction, then sent one at a time in nonce
 * order and tracked. The wallet's answer must be the transactions asked
 * (answerProblem); otherwise nothing is posted. Rejects when the wallet
 * refuses, when its answer is not what was asked or when not even the first
 * transaction reached the network; when some did, it resolves with their
 * hashes and says where it stopped, so nothing sent is ever reported as lost
 * (and nothing is offered twice).
 */
export const send = async (
  transactions: Transaction[],
  label: string
): Promise<Sent> => {
  const provider = getAccountProvider();
  const manager = TransactionManager.getInstance();
  const gasLimits = transactions.map(({ gasLimit }) => BigInt(gasLimit));
  const gasPrices = transactions.map(({ gasPrice }) => BigInt(gasPrice));
  const asked = transactions.map(askedOf);
  const watched = noncesSet(transactions);
  let signed: (Transaction | null)[];
  try {
    signed = copied((await provider.signTransactions(transactions)) ?? []);
  } finally {
    watched.done();
  }
  const nonces = watched.nonces();
  // sdk-dapp hands back an empty list when a guarded account's web wallet
  // could not co-sign: nothing was signed, so nothing can have been sent
  // (main audit D3).
  if (signed.length === 0)
    throw new Error('the wallet returned no signed transaction');
  const changed = answerProblem(asked, signed, {
    gasLimits,
    gasPrices,
    nonces
  });
  if (changed) {
    // sdk-dapp moved its stored nonce forward when the wallet signed; none
    // of them was sent.
    setAccountNonce(Number(nonces[0]));
    throw new Error(`the wallet handed back ${changed}, so nothing was sent`);
  }
  const sent: any[] = [];
  const unconfirmed: string[] = [];
  let stopped: Sent['stopped'];
  for (const [index, transaction] of signed.entries()) {
    try {
      const one = await sendOne(manager, transaction as Transaction);
      sent.push(one.entry);
      if (one.unconfirmed) {
        unconfirmed.push(one.entry.hash);
        // Its nonce may or may not be used: sending the next ones could leave
        // them waiting behind a gap. Stop, and let the reader look first.
        if (index + 1 < signed.length) {
          stopped = {
            at: index + 1,
            reason: `the network did not confirm transaction ${index + 1}; check it before signing the rest`
          };
        }
        break;
      }
    } catch (failure) {
      // sdk-dapp moved its stored nonce forward when the wallet signed; the
      // ones not sent did not use theirs (mvxsafe tx audit TX-08).
      setAccountNonce(Number(nonces[index]));
      if (sent.length === 0) throw failure;
      stopped = { at: index, reason: reasonOf(failure) };
      break;
    }
  }
  if (stopped && unconfirmed.length > 0)
    setAccountNonce(Number(nonces[stopped.at]));
  const hashes: string[] = sent
    .map((transaction: any) => transaction?.hash ?? '')
    .filter(Boolean);
  const touched = new Set<string>();
  for (const { sender, receiver } of asked) {
    touched.add(sender);
    touched.add(receiver);
  }
  const settled = () => {
    for (const address of touched) forget(address);
    window.dispatchEvent(
      new CustomEvent('mvxvest:settled', {
        detail: { addresses: [...touched] }
      })
    );
  };
  try {
    await manager.track(sent, {
      transactionsDisplayInfo: {
        processingMessage: `${label}...`,
        errorMessage: `${label} failed`,
        successMessage: `${label} done`
      },
      onSuccess: async () => settled(),
      onFail: async () => settled()
    });
  } catch {
    // Tracking only drives the toasts; the page follows each hash itself.
  }
  // And on a clock, which does not depend on the SDK's socket: a block takes
  // about six seconds, a cross-shard result a little longer.
  setTimeout(settled, 8_000);
  setTimeout(settled, 18_000);
  // From what sdk-dapp set, not from objects the wallet still holds.
  const last = (stopped?.at ?? transactions.length) - 1;
  return {
    hashes,
    stopped,
    ...(unconfirmed.length > 0 ? { unconfirmed } : {}),
    nextNonce: (nonces[last] ?? 0n) + 1n
  };
};
