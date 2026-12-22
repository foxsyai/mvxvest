import { useEffect, useRef, useState } from 'react';
import { PayoutBlock, payoutBlock } from 'chain/reads';
import { REREAD_MS, useReread } from './useReread';

/**
 * The oldest answer Sign goes on with: the minute's re-read, and the time a slow
 * read takes, one that times out once (15 s) and answers when tried again. A
 * slower one is held back and read again: one more press, never a wrong one.
 */
const SIGN_ON_MS = REREAD_MS + 30_000;

/** Per token: what stops it reaching the wallet, null for nothing, or unread. */
export type PayoutCheck = Record<string, PayoutBlock | 'unread' | null>;

const NOTHING_TO_CHECK: PayoutCheck = {};

/**
 * Reads, when a claim or cancel starts, whether the tokens it pays can reach
 * this wallet. `tokens` null: no such action now. `action` starts a new read
 * even for the same tokens. Until the wallet is asked (`started`) the answer is
 * read again every minute and when the reader comes back, and one older than
 * that is held back until the new one is in: an issuer can freeze the token
 * while the panel is open (eighth audit, nr 7). Once the wallet is asked it
 * stays: what was checked before signing does not change under the panel when
 * the page reloads after a transaction settles.
 */
export const usePayoutCheck = (
  wallet: string,
  tokens: string[] | null,
  action: unknown,
  started = false
) => {
  const key = tokens ? tokens.join(',') : null;
  const [answer, setAnswer] = useState<{
    wallet: string;
    action: unknown;
    key: string;
    check: PayoutCheck;
    at: number;
    /** Too old to sign on: a new read is on its way. */
    old?: boolean;
  } | null>(null);
  const [reading, setReading] = useState(false);
  const [asked, setAsked] = useState(0);
  const run = useRef(0);
  // A read on its way is let finish: one started again each minute, or on
  // coming back, never answered when it took longer than that (Claim all over
  // many tokens, or a slow API).
  const running = useRef(false);
  const readAgain = () => {
    if (!running.current) setAsked((value) => value + 1);
  };

  useEffect(() => {
    // Nothing to read now: what was read is forgotten and a read on its way no
    // longer counts. Vesting and Created open the same action with the same
    // token again, and an old answer would stand in for the new read: a token
    // frozen in between would reach Sign (fifth audit, merge gate's review).
    const id = ++run.current;
    if (!key) {
      running.current = false;
      setAnswer(null);
      setReading(false);
      return;
    }
    running.current = true;
    setReading(true);
    (async () => {
      const entries = await Promise.all(
        key.split(',').map(async (token) => {
          try {
            return [token, await payoutBlock(wallet, token)] as const;
          } catch {
            return [token, 'unread'] as const;
          }
        })
      );
      if (id !== run.current) return;
      running.current = false;
      setAnswer((last) => {
        const before =
          last?.wallet === wallet && last.action === action && last.key === key
            ? last.check
            : {};
        // A read that failed does not lift a block that was read.
        const check: PayoutCheck = Object.fromEntries(
          entries.map(([token, now]) => [
            token,
            now === 'unread' && before[token] ? before[token] : now
          ])
        );
        // The same object while it says the same: a new one makes the page
        // check its transactions again.
        const same = entries.every(([token]) => before[token] === check[token]);
        return {
          wallet,
          action,
          key,
          check: same ? before : check,
          at: Date.now()
        };
      });
      setReading(false);
    })();
  }, [wallet, key, action, asked]);

  useReread(
    () => {
      setAnswer(
        (last) =>
          last && { ...last, old: last.old || Date.now() - last.at > REREAD_MS }
      );
      readAgain();
    },
    [],
    !key || started
  );

  // The wallet refused after a while: what was read before it is old by now.
  useEffect(() => {
    if (!started && answer && Date.now() - answer.at > REREAD_MS) readAgain();
  }, [started]);

  /**
   * Whether the answer on the page may be signed on now, asked when Sign is
   * pressed: the timer above does not run while the laptop sleeps. An old one is
   * held back and read again. Old is older than the minute's re-read and the
   * time that read may take (SIGN_ON_MS): a little over the minute, the next
   * answer is on its way (the review of the follow-up).
   */
  const recent = () => {
    if (!key || (answer && Date.now() - answer.at <= SIGN_ON_MS)) return true;
    setAnswer((last) => last && { ...last, old: true });
    readAgain();
    return false;
  };

  return {
    recent,
    /** null until the read has answered. */
    check:
      key === null
        ? null
        : key === ''
          ? NOTHING_TO_CHECK
          : answer &&
              answer.wallet === wallet &&
              answer.key === key &&
              answer.action === action &&
              !answer.old
            ? answer.check
            : null,
    reading,
    retry: () => setAsked((value) => value + 1)
  };
};

/** Each distinct token, in order. */
export const tokensOf = (vestings: { token: string }[]) => [
  ...new Set(vestings.map((v) => v.token))
];
