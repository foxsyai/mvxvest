import { Transaction } from '@multiversx/sdk-core';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { MISSING_AFTER_MS } from 'chain/missing';
import { outcomeOf, TxOutcome } from 'chain/reads';
import { prepare, send, Sent } from 'chain/send';
import { explainWalletFailure } from 'chain/walletFailure';
import { Amount, Button, ExplorerLink, Notice, Spinner } from 'components/ui';
import { Payouts } from './Payouts';
import { RefusedNotice } from './Refused';

type Phase =
  | { step: 'checking' }
  | { step: 'ready'; transactions: Transaction[]; problems: (string | null)[] }
  | { step: 'signing' }
  | { step: 'sent'; sent: Sent; total: number }
  | { step: 'error'; message: string };

/**
 * The most a transaction can cost: its data at the full gas price, the rest at
 * the 1% the network charges for contract execution (gas price 10^9). A
 * guarded transaction's extra 50,000 is charged at the full price too.
 */
const maxFee = (tx: Transaction) => {
  const guarded = tx.guardian && !tx.guardian.isEmpty() ? 50_000n : 0n;
  const dataGas = 50_000n + guarded + 1_500n * BigInt(tx.data.length);
  const execution = tx.gasLimit > dataGas ? tx.gasLimit - dataGas : 0n;
  return dataGas * 1_000_000_000n + execution * 10_000_000n;
};

const outcomeText = (outcome?: TxOutcome) => {
  if (!outcome || outcome.status === 'pending') return 'processing';
  if (outcome.status === 'success') return 'done';
  if (outcome.status === 'missing' && outcome.unexplained)
    return 'called failed by the network without saying why: it may have gone through in part (still looking)';
  if (outcome.status === 'missing')
    return 'not found on the network for 2 minutes: most likely it did not go through (still looking)';
  if (outcome.bounced === 'created')
    return `created, but a key could not be delivered: ${outcome.reason ?? 'refused'}`;
  if (outcome.refusal?.paid.length)
    return `partly refused at this wallet: ${outcome.reason ?? 'refused'}`;
  if (outcome.bounced)
    return `booked by the contract, but refused at this wallet: ${outcome.reason ?? 'refused'}`;
  return `failed: ${outcome.reason ?? outcome.status}`;
};

/** A failed claim can have paid every token that did not come back. */
const mayHavePaid = (outcome: TxOutcome) =>
  outcome.status === 'success' || Boolean(outcome.refusal);

/**
 * Shows what will happen, checks every transaction against the network first,
 * then asks the wallet once and follows each transaction to its result.
 *
 * What is signed is always the latest check of the latest `build`: an older
 * check that answers late is dropped. Once the wallet is asked, nothing is
 * checked or offered again: a re-render of the page (sdk-dapp refreshes the
 * account when signing, the app reloads its reads when a transaction settles)
 * must never put "Sign" back in front of transactions already signed.
 */
export const TxPanel = ({
  sender,
  label,
  summary,
  build,
  firstNonce,
  onSent,
  onFinished,
  onProgress,
  onBusy,
  keepAfterSent = false,
  resume,
  maySign,
  refusalHelp,
  showPayouts = false,
  onClose
}: {
  sender: string;
  /** "Claim", "Cancel vesting #4", "Create 120 vestings". */
  label: string;
  /** What will happen, in words, shown before signing. */
  summary: ReactNode;
  build: () => Promise<Transaction[]>;
  /** The nonce to start from when earlier transactions are still pending. */
  firstNonce?: bigint;
  /** Called once, as soon as the network has accepted what it accepted. */
  onSent?: (sent: Sent) => void;
  onFinished?: (hashes: string[], outcomes: TxOutcome[]) => void;
  /**
   * Every change of what is known, pending included: a page that keeps its
   * own record (Create) must hear of a missing transaction even while
   * another is still processing.
   */
  onProgress?: (hashes: string[], outcomes: TxOutcome[]) => void;
  /** True when the wallet is asked; false again if nothing was sent. */
  onBusy?: (busy: boolean) => void;
  /** Once sent, stays on the page (no Close): the page keeps its record. */
  keepAfterSent?: boolean;
  /**
   * The page's own record of this signing, which outlives the panel (a
   * disconnect, an account switch, a re-render that removes it): what was
   * sent, or that the wallet is being asked. A panel mounted again from it
   * never checks or offers "Sign" again.
   */
  resume?: { sent?: Sent; signing?: boolean; total: number };
  /**
   * Asked when Sign is pressed: false holds the wallet back, and the page says
   * what it reads again first.
   */
  maySign?: () => boolean;
  /** More the page can say when the network would refuse (which item blocks). */
  refusalHelp?: (problems: (string | null)[]) => ReactNode;
  /** Claims and cancels: once final, say what was paid (from the events). */
  showPayouts?: boolean;
  onClose: () => void;
}) => {
  const [phase, setPhase] = useState<Phase>(() =>
    resume?.sent
      ? { step: 'sent', sent: resume.sent, total: resume.total }
      : resume?.signing
        ? { step: 'signing' }
        : { step: 'checking' }
  );
  const [outcomes, setOutcomes] = useState<Record<string, TxOutcome>>({});
  const run = useRef(0);
  const locked = useRef(Boolean(resume?.sent || resume?.signing));
  // This panel asked the wallet itself (rather than being mounted while
  // another instance of it did).
  const signingHere = useRef(false);

  const check = async () => {
    if (locked.current) return;
    const id = ++run.current;
    setPhase({ step: 'checking' });
    try {
      const prepared = await prepare(sender, await build(), firstNonce);
      if (id === run.current && !locked.current)
        setPhase({ step: 'ready', ...prepared });
    } catch (failure) {
      if (id === run.current && !locked.current) {
        setPhase({
          step: 'error',
          message: `Could not prepare it: ${String((failure as any)?.message ?? failure)}`
        });
      }
    }
  };

  useEffect(() => {
    check();
    // Only a new build (or sender) asks for a new check, never a re-render.
  }, [build, sender]);

  // The page's record wins: a send that finished while this panel was off
  // screen shows as sent; a signing that ended with nothing sent can be
  // checked again.
  useEffect(() => {
    if (resume?.sent) {
      if (phase.step !== 'sent') {
        locked.current = true;
        setPhase({ step: 'sent', sent: resume.sent, total: resume.total });
      }
    } else if (
      !resume?.signing &&
      phase.step === 'signing' &&
      !signingHere.current
    ) {
      locked.current = false;
      check();
    }
  }, [resume?.sent, resume?.signing]);

  const sign = async (transactions: Transaction[]) => {
    locked.current = true;
    signingHere.current = true;
    run.current++;
    setPhase({ step: 'signing' });
    onBusy?.(true);
    try {
      const sent = await send(transactions, label);
      setPhase({ step: 'sent', sent, total: transactions.length });
      onSent?.(sent);
    } catch (failure) {
      // send() rejects only when nothing can have reached the network (a
      // send that may have arrived resolves as unconfirmed): checking again
      // is safe.
      locked.current = false;
      signingHere.current = false;
      onBusy?.(false);
      setPhase({
        step: 'error',
        message: explainWalletFailure(failure, label)
      });
    }
  };

  // Follow each sent transaction until the network has its result.
  useEffect(() => {
    if (phase.step !== 'sent') return;
    const { hashes } = phase.sent;
    let stopped = false;
    const unknownSince = new Map<string, number>();
    let reported = '';
    let shown = '';
    const poll = async () => {
      const next: Record<string, TxOutcome> = {};
      for (const hash of hashes) {
        let outcome: TxOutcome = await outcomeOf(hash).catch(() => ({
          status: 'pending' as const
        }));
        if (outcome.unknown || outcome.unexplained) {
          const since = unknownSince.get(hash) ?? Date.now();
          unknownSince.set(hash, since);
          if (Date.now() - since > MISSING_AFTER_MS)
            outcome = { status: 'missing', unexplained: outcome.unexplained };
        } else unknownSince.delete(hash);
        next[hash] = outcome;
      }
      if (stopped) return;
      setOutcomes(next);
      const statuses = hashes.map((hash) => next[hash].status);
      const progress = hashes
        .map((hash) => `${next[hash].status}:${next[hash].unexplained}`)
        .join(',');
      if (progress !== shown) {
        shown = progress;
        onProgress?.(
          hashes,
          hashes.map((hash) => next[hash])
        );
      }
      if (statuses.includes('pending')) {
        setTimeout(poll, 3_000);
        return;
      }
      // Reported again whenever it changes: a transaction called missing
      // that turns up after all.
      const signature = statuses.join(',');
      if (signature !== reported) {
        reported = signature;
        // The chain has its result now: every read is fetched again (the
        // timers in send() can run before a slow cross-shard result is in,
        // and a read cached then would show the old state for 2 minutes).
        // (chain/network.ts clears its cache on "mvxvest:final".)
        window.dispatchEvent(new CustomEvent('mvxvest:final'));
        window.dispatchEvent(new CustomEvent('mvxvest:settled'));
        onFinished?.(
          hashes,
          hashes.map((hash) => next[hash])
        );
      }
      // "Missing" is never final: the page keeps looking, more slowly.
      if (statuses.includes('missing')) setTimeout(poll, 6_000);
    };
    poll();
    return () => {
      stopped = true;
    };
  }, [phase.step]);

  return (
    <div className='space-y-4'>
      <div className='text-sm'>{summary}</div>
      {phase.step === 'checking' && (
        <Spinner label='Checking with the network' />
      )}
      {phase.step === 'ready' && (
        <>
          {phase.problems.some(Boolean) ? (
            <Notice tone='danger'>
              The network would refuse{' '}
              {phase.transactions.length > 1
                ? 'some of these transactions'
                : 'this transaction'}
              , so nothing is sent:
              <ul className='mt-2 list-disc pl-5'>
                {phase.problems.map((problem, index) =>
                  problem ? (
                    <li key={index}>
                      {phase.transactions.length > 1
                        ? `Transaction ${index + 1}: `
                        : ''}
                      {problem}
                    </li>
                  ) : null
                )}
              </ul>
              {refusalHelp?.(phase.problems)}
            </Notice>
          ) : (
            <Notice>
              {phase.transactions.length === 1
                ? 'Checked with the network: it would go through.'
                : `Checked with the network: all ${phase.transactions.length} transactions would go through. Your wallet asks for all of them together (a Ledger confirms each one on the device).`}{' '}
              Network fee, at most{' '}
              <Amount
                units={phase.transactions.reduce(
                  (sum, tx) => sum + maxFee(tx),
                  0n
                )}
                decimals={18}
                ticker='EGLD'
              />{' '}
              at the standard gas price (more if you raise it in your wallet).
            </Notice>
          )}
          <div className='flex flex-wrap gap-2'>
            <Button
              disabled={phase.problems.some(Boolean)}
              onClick={() => {
                if (maySign?.() ?? true) sign(phase.transactions);
              }}
            >
              Sign in your wallet
            </Button>
            <Button variant='secondary' onClick={onClose}>
              Not now
            </Button>
          </div>
        </>
      )}
      {phase.step === 'signing' && <Spinner label='Waiting for your wallet' />}
      {phase.step === 'sent' && (
        <div className='space-y-2'>
          {phase.sent.unconfirmed?.length ? (
            <Notice tone='warn'>
              The network did not confirm that it received{' '}
              {phase.sent.unconfirmed.length === 1
                ? 'one transaction'
                : `${phase.sent.unconfirmed.length} transactions`}{' '}
              (the connection timed out). It may well have gone through: it is
              followed below. Do not sign it again before it shows done or not
              found.
            </Notice>
          ) : null}
          {phase.sent.stopped ? (
            <Notice tone='warn'>
              {phase.sent.hashes.length} of {phase.total} transactions were
              sent. Transaction {phase.sent.stopped.at + 1}
              {phase.sent.stopped.at + 1 < phase.total
                ? ' and the ones after it were'
                : ' was'}{' '}
              not sent ({phase.sent.stopped.reason}): what they hold was not
              done. Nothing here sends them again by itself.
            </Notice>
          ) : null}
          {Object.values(outcomes).some(
            (outcome) => outcome.status === 'missing' && !outcome.unexplained
          ) && (
            <Notice tone='warn'>
              A transaction below has not been seen on the network for 2
              minutes. Do not sign it again: it may still turn up. Before
              signing anything else, disconnect and connect your wallet again
              (your wallet session still counts it and would queue the next
              transaction behind it).
            </Notice>
          )}
          {Object.values(outcomes).some(
            (outcome) => outcome.status === 'missing' && outcome.unexplained
          ) && (
            <Notice tone='warn'>
              The network calls a transaction below failed without saying why.
              Do not sign it again before the explorer shows what it did: the
              contract may have carried it out.
            </Notice>
          )}
          <p className='text-sm font-semibold'>Sent. Following the result:</p>
          <ul className='space-y-1 text-sm'>
            {phase.sent.hashes.map((hash, index) => (
              <li key={hash} className='flex flex-wrap items-center gap-2'>
                <span className='text-muted'>Transaction {index + 1}:</span>
                <span
                  className={
                    outcomes[hash]?.status === 'success'
                      ? 'text-ok'
                      : outcomes[hash]?.bounced
                        ? 'text-warn'
                        : outcomes[hash]?.status &&
                            outcomes[hash].status !== 'pending'
                          ? 'text-danger'
                          : ''
                  }
                >
                  {outcomeText(outcomes[hash])}
                </span>
                <ExplorerLink path={`/transactions/${hash}`}>
                  view on the explorer
                </ExplorerLink>
              </li>
            ))}
          </ul>
          {phase.sent.hashes.map((hash) =>
            outcomes[hash]?.bounced ? (
              <RefusedNotice key={hash} outcome={outcomes[hash]} />
            ) : null
          )}
          {showPayouts &&
            phase.sent.hashes.every(
              (hash) => outcomes[hash] && outcomes[hash].status !== 'pending'
            ) &&
            phase.sent.hashes.some((hash) => mayHavePaid(outcomes[hash])) && (
              <Payouts
                sender={sender}
                hashes={phase.sent.hashes.filter((hash) =>
                  mayHavePaid(outcomes[hash])
                )}
              />
            )}
          {!keepAfterSent && (
            <Button variant='secondary' onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      )}
      {phase.step === 'error' && (
        <div className='space-y-2'>
          <Notice tone='danger'>{phase.message}</Notice>
          <div className='flex gap-2'>
            <Button onClick={check}>Check again</Button>
            <Button variant='secondary' onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
