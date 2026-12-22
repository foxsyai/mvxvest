import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { olderPullable, tokenVestings } from 'chain/mine';
import { vesting as client } from 'chain/vesting';
import {
  Amount,
  Badge,
  Button,
  Card,
  Info,
  Notice,
  PageTitle,
  Progress,
  Spinner
} from 'components/ui';
import { CreatorLabel } from 'components/vesting/CreatorLabel';
import {
  IssuerPowers,
  IssuerUnread,
  ShortfallNotice
} from 'components/vesting/TokenTrust';
import {
  useAsync,
  useDeficit,
  useKeyCollections,
  useReread,
  useToken
} from 'hooks';
import { unlockCalendar } from 'vesting/calendar';
import type { Vesting } from 'vesting/client';
import { STATUS_LABEL, statusOf } from 'vesting/describe';
import { formatAmount } from 'vesting/format';
import { isTokenId, keyId } from 'vesting/identifiers';
import { vestedWithCancel } from 'vesting/schedule';

const monthLabel = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC'
});

/**
 * The token page's address segment, checked before anything is read or shown:
 * text that is not a token identifier is never echoed (fourth audit, WEB-1),
 * and mvxvest's own key collections, pasted from a wallet, say what they are
 * (RT1).
 */
export const Token = () => {
  const identifier = useParams().token ?? '';
  // The collections the contract mints from, the build's until it answers
  // (sixth audit, A6-FRK-03).
  const collections = useKeyCollections().shown;
  const keys =
    identifier === collections.claim
      ? 'claim'
      : identifier === collections.cancel
        ? 'cancel'
        : null;
  if (!isTokenId(identifier) || keys)
    return (
      <div className='space-y-4'>
        <PageTitle back title='Token' />
        <Notice tone='warn'>
          {keys
            ? `This is mvxvest's collection of ${keys} keys, not a token. Look a key up by its full identifier (such as ${keyId(identifier, 7)}) or by its vesting number.`
            : 'Not a token identifier. One looks like FOXSY-5d5f3e: a ticker, a dash and six letters or digits.'}
        </Notice>
      </div>
    );
  return <TokenView key={identifier} identifier={identifier} />;
};

/** The ticker of an identifier: what comes before the dash. */
const tickerOf = (identifier: string) => identifier.split('-')[0];

/**
 * Another collection with the ticker of one of mvxvest's key collections, as
 * a marketplace shows it, is a look-alike: anyone can issue one whose keys
 * carry the real names (sixth audit, A6-FRK-08). Shown above whatever the
 * API answers for it, which for a collection is "no such token".
 */
const LookAlike = ({ identifier }: { identifier: string }) => {
  // The collections the contract mints from, as on the rest of the page
  // (A6-FRK-03).
  const keyCollections = useKeyCollections().shown;
  const kind = (['claim', 'cancel'] as const).find(
    (k) =>
      keyCollections[k] &&
      keyCollections[k] !== identifier &&
      tickerOf(keyCollections[k]) === tickerOf(identifier)
  );
  if (!kind) return null;
  return (
    <Notice tone='warn'>
      Not one of mvxvest&apos;s key collections on this network. mvxvest&apos;s{' '}
      {kind} keys are {keyCollections[kind]}: another collection with the same
      ticker is a look-alike, whatever its keys&apos; names or pictures say.
    </Notice>
  );
};

const runsCancelable = (v: Vesting) => v.cancelable && v.cancelledAt === 0;

/** "the 2,001 oldest vestings", "the 1 older vesting" */
const theVestings = (n: number, which: string) =>
  `the ${n.toLocaleString('en-US')} ${which} ${n === 1 ? 'vesting' : 'vestings'}`;

/**
 * The most vestings read again each minute: 100 take two reads, at four a second
 * for the whole app.
 */
const REREAD_AT_MOST = 500;

/** Every vesting of one token: what is locked, vested and claimed, and when it unlocks. */
const TokenView = ({ identifier }: { identifier: string }) => {
  const token = useToken(identifier);
  const {
    shortfall,
    failed: shortfallUnread,
    reload: rereadDeficit
  } = useDeficit(identifier);
  const [shown, setShown] = useState(50);
  const data = useAsync(async () => {
    const [totals, { list, count }] = await Promise.all([
      client.tokenTotals(identifier),
      tokenVestings(identifier)
    ]);
    return { totals, list, count };
  }, [identifier]);
  // A lock can be buried under newer vestings (sixth audit, A6-KEY-01): what
  // the holders of cancel keys can pull back is read from the older ones too.
  // It stops reading once the page is left: it can take many reads.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const older = useAsync(async () => {
    const read = data.data;
    if (!read || read.count <= read.list.length) return null;
    return olderPullable(
      identifier,
      read.count,
      read.list.length,
      undefined,
      () => gone.current
    );
    // Not at each new reading of the same vestings: it can take many reads.
  }, [identifier, data.data?.count, data.data?.list.length]);

  // As the vesting page does (sixth audit, A6-RED-05): whoever judges a lock by
  // this page sees what the contract holds and what the issuer did by now. Past
  // REREAD_AT_MOST vestings the list and the totals beside it stay as first read.
  const few = (data.data?.list.length ?? 0) <= REREAD_AT_MOST;
  useReread(
    () => {
      if (few) data.reload();
      rereadDeficit();
      token.reload();
    },
    [
      `getDeficit:${JSON.stringify([identifier])}`,
      `/tokens/${identifier}`,
      ...(few && data.data
        ? [
            `getTokenTotals:${JSON.stringify([identifier])}`,
            `getVestingCountByToken:${JSON.stringify([identifier])}`,
            `getVestingsByToken:[${JSON.stringify(identifier)},`,
            'getVestings:['
          ]
        : [])
    ],
    !data.data
  );

  if (!data.data || token.decimals === undefined) {
    const failed = (data.error && !data.data) || token.failed;
    return (
      <div className='space-y-4'>
        <PageTitle back title={identifier} />
        <LookAlike identifier={identifier} />
        {token.missing ? (
          <Notice tone='warn'>No such token on this network.</Notice>
        ) : failed ? (
          <>
            <Notice tone='warn'>
              This token could not be read right now: the network did not
              answer.
            </Notice>
            <Button
              onClick={() => {
                if (!data.data) data.reload();
                if (token.failed) token.reload();
              }}
            >
              Try again
            </Button>
          </>
        ) : (
          <Spinner />
        )}
      </div>
    );
  }

  const { totals, list, count } = data.data;
  const now = Math.floor(Date.now() / 1000);
  const locked = totals.deposited - totals.claimed - totals.refunded;
  const vestedNow = list.reduce(
    (sum, v) => sum + vestedWithCancel(v.schedule, v.total, v.cancelledAt, now),
    0n
  );
  const committed = list.reduce(
    (sum, v) => sum + (v.cancelledAt ? v.finalAmount : v.total),
    0n
  );
  // With more vestings than are read, what is vested and when it unlocks is
  // computed from the newest ones only; the contract's totals are exact.
  const partial = count > list.length;
  // A lock its creator can undo is not a lock (fifth audit, RT-2): what the
  // holders of the cancel keys can still pull back.
  const pullable = list.reduce(
    (sum, v) => (runsCancelable(v) ? sum + v.total - v.vested : sum),
    0n
  );
  const olderCount = count - list.length;
  const pullableAll = pullable + (older.data?.pullable ?? 0n);
  // Exact once every vesting of the token was read for it.
  const counted = !partial || (older.data != null && older.data.unread === 0);
  const claimedListed = list.reduce((sum, v) => sum + v.claimed, 0n);
  const calendar = unlockCalendar(list, now);
  const biggest = calendar.reduce(
    (max, month) => (month.unlocked > max ? month.unlocked : max),
    0n
  );
  const d = token.decimals;

  return (
    <div className='space-y-6'>
      <PageTitle
        back
        title={token.ticker || identifier}
        lead={`${identifier}${token.verified === false ? ' (unverified: no registered logo or description)' : ''} · ${count.toLocaleString('en-US')} vestings`}
        info='Every vesting of this token, read from the contract.'
      />
      <LookAlike identifier={identifier} />
      <ShortfallNotice
        shortfall={shortfall}
        failed={shortfallUnread}
        decimals={d}
        ticker={token.ticker}
      />
      {token.known && <IssuerPowers token={token} />}
      <IssuerUnread token={token} />
      <Card className='space-y-4'>
        {Boolean(data.error) && (
          <p className='text-xs text-warn'>
            The vestings of this token could not be read again just now: the
            figures below may be out of date.
          </p>
        )}
        {!few && (
          <p className='text-xs text-muted'>
            With more than {REREAD_AT_MOST.toLocaleString('en-US')} vestings,
            the list and the figures below are not read again while the page
            stays open: reload it for those of now.
          </p>
        )}
        <dl className='grid grid-cols-2 gap-4 sm:grid-cols-4'>
          <div>
            <dt className='text-xs text-muted'>Deposited in total</dt>
            <dd className='font-semibold'>
              <Amount
                digits={2}
                units={totals.deposited}
                decimals={d}
                ticker={token.ticker}
              />
            </dd>
          </div>
          <div>
            <dt className='text-xs text-muted'>Still in the contract</dt>
            <dd className='font-semibold'>
              {shortfall ? (
                <span className='text-danger'>
                  less than it owes, see above
                </span>
              ) : (
                <>
                  <Amount
                    digits={2}
                    units={locked}
                    decimals={d}
                    ticker={token.ticker}
                  />
                  {pullableAll > 0n && (
                    <span className='block text-xs font-normal text-warn'>
                      {!counted && 'at least '}
                      <Amount
                        digits={2}
                        units={pullableAll}
                        decimals={d}
                        ticker={token.ticker}
                      />{' '}
                      can still be pulled back by cancel key holders
                    </span>
                  )}
                  {!counted && (
                    <span className='block text-xs font-normal text-warn'>
                      {older.data ? (
                        <>
                          Not read: {theVestings(older.data.unread, 'oldest')}.
                          Whoever holds the cancel key of a cancelable one among
                          them can pull back what has not vested.
                        </>
                      ) : older.error && !older.loading ? (
                        <>
                          Not counted: what cancel key holders can pull back
                          from {theVestings(olderCount, 'older')}, which could
                          not be read.{' '}
                          <button
                            type='button'
                            onClick={older.reload}
                            className='text-accent hover:underline'
                          >
                            Try again
                          </button>
                        </>
                      ) : (
                        <>
                          Still reading {theVestings(olderCount, 'older')} for
                          cancel keys.
                        </>
                      )}
                    </span>
                  )}
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className='text-xs text-muted'>Vested so far</dt>
            <dd>
              <Amount
                digits={2}
                units={vestedNow}
                decimals={d}
                ticker={token.ticker}
              />
            </dd>
          </div>
          <div>
            <dt className='text-xs text-muted'>Claimed / refunded on cancel</dt>
            <dd>
              <Amount digits={2} units={totals.claimed} decimals={d} /> /{' '}
              <Amount digits={2} units={totals.refunded} decimals={d} />
            </dd>
          </div>
        </dl>
        <Progress
          total={committed === 0n ? 1n : committed}
          vested={vestedNow}
          claimed={partial ? claimedListed : totals.claimed}
        />
        {partial && (
          <p className='text-xs text-muted'>
            Deposited, in the contract, claimed and refunded are the
            contract&apos;s totals. Vested so far, the bar and the calendar
            below are computed from the newest{' '}
            {list.length.toLocaleString('en-US')} of{' '}
            {count.toLocaleString('en-US')} vestings.
            {counted &&
              ' What cancel key holders can pull back is read from all of them.'}
          </p>
        )}
      </Card>

      <Card>
        <h2 className='mb-4 flex items-center font-bold'>
          Unlock calendar
          <Info>
            What vests each month over the next two years (months in UTC).
          </Info>
        </h2>
        <div className='space-y-1.5'>
          {calendar.map((month) => (
            <div key={month.start} className='flex items-center gap-3 text-sm'>
              <span className='w-20 shrink-0 text-muted'>
                {monthLabel.format(new Date(month.start * 1000))}
              </span>
              <div className='h-2 flex-1 rounded-full bg-raised'>
                <div
                  className='h-2 rounded-full bg-accent'
                  style={{
                    width: `${biggest === 0n ? 0 : Number((month.unlocked * 1000n) / biggest) / 10}%`
                  }}
                />
              </div>
              <span className='w-36 shrink-0 text-right tabular'>
                {formatAmount(month.unlocked, d, 2)}
              </span>
            </div>
          ))}
        </div>
        {pullable > 0n && (
          <p className='mt-3 text-xs text-warn'>
            This calendar counts up to{' '}
            <Amount
              digits={2}
              units={pullable}
              decimals={d}
              ticker={token.ticker}
            />{' '}
            of cancelable vestings as if it will vest. Whoever holds their
            cancel keys can stop them before it does and keep it.
          </p>
        )}
      </Card>

      <Card>
        <h2 className='mb-3 font-bold'>Vestings</h2>
        <div className='overflow-x-auto'>
          <table className='w-full text-sm'>
            <thead>
              <tr className='border-b border-line text-left text-xs text-muted'>
                <th className='py-2 pr-3 font-semibold'>Vesting</th>
                <th className='py-2 pr-3 text-right font-semibold'>Total</th>
                <th className='py-2 pr-3 text-right font-semibold'>Vested</th>
                <th className='py-2 pr-3 text-right font-semibold'>Claimed</th>
                <th className='py-2 font-semibold'>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, shown).map((v) => (
                <tr key={v.id} className='border-b border-line/60'>
                  {/* A label in its box keeps a readable width on a phone. */}
                  <td className='min-w-40 py-1.5 pr-3'>
                    <Link to={`/v/${v.id}`} className='hover:text-accent'>
                      #{v.id}{' '}
                      {v.label && (
                        <span className='text-muted'>
                          <CreatorLabel text={v.label} />
                        </span>
                      )}
                    </Link>
                  </td>
                  <td className='py-1.5 pr-3 text-right'>
                    <Amount units={v.total} decimals={d} />
                  </td>
                  <td className='py-1.5 pr-3 text-right'>
                    <Amount units={v.vested} decimals={d} />
                  </td>
                  <td className='py-1.5 pr-3 text-right'>
                    <Amount units={v.claimed} decimals={d} />
                  </td>
                  <td className='py-1.5'>
                    <Badge>{STATUS_LABEL[statusOf(v, now)]}</Badge>
                    {runsCancelable(v) && (
                      <span
                        className='ml-2 text-xs text-warn'
                        title='Whoever holds the cancel key can stop it'
                      >
                        cancelable
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {list.length > shown && (
          <button
            type='button'
            onClick={() => setShown(shown + 100)}
            className='mt-3 text-sm text-accent hover:underline'
          >
            Show {Math.min(100, list.length - shown)} more of {list.length}
          </button>
        )}
        {count > list.length && (
          <p className='mt-2 text-xs text-muted'>
            The {list.length} most recent are listed.
          </p>
        )}
      </Card>
    </div>
  );
};
