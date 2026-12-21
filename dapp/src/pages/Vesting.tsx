import { ReactNode, useCallback, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { historyOf, keyHolder } from 'chain/reads';
import { vesting as client } from 'chain/vesting';
import { OwnersOnly } from 'components/tx/Refused';
import { TxPanel } from 'components/tx/TxPanel';
import {
  AddressText,
  Amount,
  Badge,
  Button,
  Card,
  ExplorerLink,
  Info,
  Notice,
  PageTitle,
  Progress,
  Spinner,
  When
} from 'components/ui';
import { ScheduleChart } from 'components/vesting/Chart';
import { CreatorLabel } from 'components/vesting/CreatorLabel';
import { PayoutGate } from 'components/vesting/PayoutCheck';
import { ReleaseTable } from 'components/vesting/ReleaseTable';
import { IssuerPowers, ShortfallNotice } from 'components/vesting/TokenTrust';
import { contractAddress } from 'config';
import {
  useAsync,
  useDeficit,
  useKeyStamping,
  usePayoutCheck,
  useReread,
  useSigningRecord,
  useToken
} from 'hooks';
import { useGetAccount, useGetIsLoggedIn } from 'lib';
import { describeCurve, STATUS_LABEL, statusOf } from 'vesting/describe';
import { isVestingNumber, keyId } from 'vesting/identifiers';
import { nextRelease } from 'vesting/schedule';

const Fact = ({
  label,
  children
}: {
  label: ReactNode;
  children: ReactNode;
}) => (
  <div>
    <dt className='text-xs text-muted'>{label}</dt>
    <dd className='mt-0.5'>{children}</dd>
  </div>
);

/**
 * A key by its identifier, as a wallet, the explorer and a marketplace show it
 * (VESTKEY-f56bea-0a): never the collection and a decimal number, which reads
 * as the identifier of another key (sixth audit, A6-RED-04).
 */
const KeyName = ({
  collection,
  nonce
}: {
  collection: string;
  nonce: number;
}) => {
  const id = keyId(collection, nonce);
  return (
    <span className='break-all font-mono'>
      <ExplorerLink path={`/nfts/${id}`}>{id}</ExplorerLink>
    </span>
  );
};

/**
 * A key sent to a smart contract that could not take it comes back to the
 * vesting contract, which holds it until the owners send it on (main audit
 * D4). Only they can: the creator cannot (sixth audit, A6-RED-02). `ask`: say
 * how to reach them, when no notice above says it already.
 */
const Bounced = ({ ask = false }: { ask?: boolean }) => (
  <>
    <span className='text-warn'>
      could not be delivered: the vesting contract holds it until the owners
      send it on
      <Info label='About a returned key'>
        The wallet or smart contract it was sent to could not receive it, so it
        came back. Nothing is lost: the tokens stay in the contract. Only the
        owners&apos; multisig can send the key on, by a vote
        (recoverBouncedKey); the creator cannot. It belongs to the address it
        was going to, as the events of that transaction show.
      </Info>
    </span>
    {ask && (
      <span className='mt-1 block text-sm'>
        <OwnersOnly />
      </span>
    )}
  </>
);

/**
 * An offer is paid when the key's holder accepts it, which they can do right
 * after a claim: reading this page right before paying does not cover it
 * (sixth audit, A6-KEY-06).
 */
const NO_OFFERS =
  'Never leave an offer on a claim key or on the collection: an offer is paid when the holder accepts it, which can be right after they claimed.';

/**
 * The vesting page's address segment, checked before anything is read or
 * shown: text that is not a vesting number is never echoed (fourth audit,
 * WEB-1).
 */
export const VestingPage = () => {
  const id = useParams().id ?? '';
  if (!isVestingNumber(id))
    return (
      <div className='space-y-4'>
        <PageTitle back title='Vesting' />
        <Notice tone='warn'>
          Not a vesting number. A vesting number is a whole number, such as 7.
        </Notice>
      </div>
    );
  return <VestingView key={id} />;
};

const VestingView = () => {
  const params = useParams();
  const id = Number(params.id);
  // Set by the Key page when a cancel key was looked up (sixth audit, A6-KEY-05).
  const cancelKeyLookedUp = useSearchParams()[0].get('key') === 'cancel';
  const isLoggedIn = useGetIsLoggedIn();
  const { address } = useGetAccount();
  const [action, setAction] = useState<'claim' | 'cancel' | null>(null);
  const signing = useSigningRecord();
  const start = (next: 'claim' | 'cancel') => {
    signing.clear();
    setAction(next);
  };
  const close = () => {
    signing.clear();
    setAction(null);
  };

  const data = useAsync(async () => {
    if (!Number.isSafeInteger(id) || id < 1)
      throw new Error('not a vesting number');
    const [v, collections] = await Promise.all([
      client.vesting(id),
      client.collections()
    ]);
    // undefined: could not be read now; null: burned.
    const [claimHolder, cancelHolder] = await Promise.all([
      keyHolder(collections.claim, v.claimNonce).catch(() => undefined),
      v.cancelNonce
        ? keyHolder(collections.cancel, v.cancelNonce).catch(() => undefined)
        : Promise.resolve(null)
    ]);
    return { v, collections, claimHolder, cancelHolder };
  }, [id]);
  const history = useAsync(() => historyOf(id), [id]);
  const stamping = useKeyStamping();
  const v = data.data?.v;
  const token = useToken(v?.token);
  const {
    shortfall,
    failed: shortfallUnread,
    reload: rereadDeficit
  } = useDeficit(v?.token);
  // What this action would pay this wallet, if anything.
  const pays =
    v &&
    ((action === 'claim' && v.claimable > 0n) ||
      (action === 'cancel' && v.total > v.vested))
      ? v.token
      : undefined;
  const payout = usePayoutCheck(
    address,
    action ? (pays ? [pays] : []) : null,
    action,
    signing.started(address)
  );

  const buildClaim = useCallback(
    () =>
      client
        .claim(address, data.data!.collections.claim, [v!.claimNonce])
        .then((tx) => [tx]),
    [address, data.data, v]
  );
  const buildCancel = useCallback(
    () =>
      client
        .cancel(address, data.data!.collections.cancel, [v!.cancelNonce])
        .then((tx) => [tx]),
    [address, data.data, v]
  );
  // The figures go on following the chain while the page stays open: a buyer
  // reads it right before paying, while a seller may have claimed meanwhile
  // (sixth audit, A6-RED-05). The vesting, who holds its keys,
  // whether the contract holds what it owes and what the issuer has done to
  // the token (eighth audit, nr 6 and 8) are asked anew; the history comes
  // through the cache. Not while a signing panel is open: what it is about to
  // sign must not change under it.
  const collections = data.data?.collections;
  useReread(
    () => {
      data.reload();
      history.reload();
      rereadDeficit();
      token.reload();
    },
    v && collections
      ? [
          `getVesting:[${v.id}]`,
          `/nfts/${keyId(collections.claim, v.claimNonce)}`,
          v.cancelNonce
            ? `/nfts/${keyId(collections.cancel, v.cancelNonce)}`
            : '',
          `getDeficit:${JSON.stringify([v.token])}`,
          `/tokens/${v.token}`
        ]
      : [],
    action !== null
  );

  if (data.error && !v) {
    // Only the contract's own answer means there is no such vesting; a busy
    // or unreachable API is a reason to try again, not a verdict.
    const unknown = /unknown vesting|not a vesting number/i.test(
      String((data.error as any)?.message ?? data.error)
    );
    return (
      <div className='space-y-4'>
        <PageTitle back title={`Vesting #${params.id}`} />
        {unknown ? (
          <Notice tone='warn'>
            No vesting with this number on this network.
          </Notice>
        ) : (
          <>
            <Notice tone='danger'>
              Could not read this vesting right now: the network did not answer.
              Nothing is wrong with the vesting itself.
            </Notice>
            <Button onClick={data.reload} disabled={data.loading}>
              Try again
            </Button>
          </>
        )}
      </div>
    );
  }
  if (!v) return <Spinner />;

  const now = Math.max(Math.floor(Date.now() / 1000), v.timestamp);
  const status = statusOf(v, now);
  const next = v.cancelledAt ? null : nextRelease(v.schedule, v.total, now);
  const { claimHolder, cancelHolder } = data.data!;
  const holdsClaim = isLoggedIn && claimHolder === address;
  const holdsCancel =
    isLoggedIn && cancelHolder === address && v.cancelledAt === 0;
  const canClaim =
    holdsClaim &&
    (v.claimable > 0n || (v.cancelledAt !== 0 && v.claimed === v.finalAmount));
  const ticker = token.ticker;
  const events = history.data ?? [];
  const refusedClaims = events
    .filter((event) => event.kind === 'claimed' && event.refused)
    .reduce((sum, event) => sum + event.amount, 0n);
  const refundRefused = events.some(
    (event) => event.kind === 'cancelled' && event.refused
  );

  return (
    <div className='space-y-6'>
      <div className='flex flex-wrap items-start justify-between gap-4'>
        <PageTitle
          back
          title={`Vesting #${v.id}`}
          lead={
            <>
              {v.label && (
                <>
                  <span className='font-semibold text-ink'>
                    <CreatorLabel text={v.label} />
                  </span>
                  <span>, the creator&apos;s label. </span>
                </>
              )}
              <Amount
                units={v.total}
                decimals={token.decimals}
                ticker={ticker}
              />{' '}
              of{' '}
              <Link
                to={`/t/${v.token}`}
                className='text-accent hover:underline'
              >
                {v.token}
              </Link>
              {token.verified === false && (
                <span className='ml-1.5 text-sm font-semibold text-warn'>
                  unverified
                </span>
              )}
              , {describeCurve(v.schedule).toLowerCase()}.
            </>
          }
        />
        <Badge
          tone={
            status === 'cancelled'
              ? 'cancel'
              : status === 'vesting'
                ? 'accent'
                : 'info'
          }
        >
          {STATUS_LABEL[status]}
        </Badge>
      </div>

      {/* Someone offered a cancel key reads what the claim key can claim:
          nothing on this page is theirs to claim (sixth audit, A6-KEY-05). */}
      {cancelKeyLookedUp && (
        <Notice tone='warn'>
          <b>You looked up this vesting&apos;s cancel key.</b> A cancel key
          cannot claim.
        </Notice>
      )}
      {/* The chain's books go on saying "claimed" after a payout was refused
          at the wallet, and the claim key is gone from it: only this page can
          say what really happened (fifth audit, RT-1). */}
      {claimHolder === contractAddress && (
        <Notice tone='warn'>
          <b>The contract itself holds this claim key.</b> It came back because
          the wallet or smart contract it went to could not receive it or a
          payout with it. Nobody can claim from this vesting until it moves.{' '}
          <OwnersOnly />
        </Notice>
      )}
      {refusedClaims > 0n && (
        <Notice tone='warn'>
          <Amount
            units={refusedClaims}
            decimals={token.decimals}
            ticker={ticker}
          />{' '}
          of what this page counts as claimed never reached a wallet: the wallet
          refused it and it went back to the contract. Unless the owners have
          sent it on since, the contract still holds it. <OwnersOnly />
        </Notice>
      )}
      <ShortfallNotice
        shortfall={shortfall}
        failed={shortfallUnread}
        decimals={token.decimals}
        ticker={ticker}
      >
        {claimHolder !== null && (
          <p className='mt-1'>
            Before you buy its claim key: it may pay nothing now, whatever this
            vesting&apos;s schedule says.
          </p>
        )}
      </ShortfallNotice>

      {/* The claim key never changes after its mint: on a marketplace it looks
          the same whatever was claimed, and the holder of the cancel key can
          stop the vesting right after a sale. Only this page knows (fourth
          audit, RT1 and DT-5; the sales email of 19 Oct 2026). */}
      {/* With the stamp off, a key's name stops following its claims: a
          stale figure that looks exact. The Cancelable notice says it for a
          cancelable vesting; every other key still out is sold just the same
          (version 3's audit, V3O-2). */}
      {stamping === false &&
        claimHolder !== null &&
        !(v.cancelable && v.cancelledAt === 0) && (
          <Notice tone='warn'>
            The owner has turned the stamp off: a claim key&apos;s name no
            longer shows what has been claimed since. Before buying this one,
            read this page right before paying. {NO_OFFERS}
          </Notice>
        )}
      {v.cancelable && v.cancelledAt === 0 && (
        <Notice tone='warn'>
          <b>Cancelable.</b> Before you buy its claim key: whoever holds the
          cancel key
          {cancelHolder && cancelHolder !== contractAddress && (
            <>
              {' '}
              (<AddressText address={cancelHolder} />)
            </>
          )}{' '}
          can stop this vesting at any moment and keep what has not vested by
          then (now about{' '}
          <Amount
            units={v.total - v.vested}
            decimals={token.decimals}
            ticker={ticker}
          />
          ). Read this page right before paying:{' '}
          {stamping === true ? (
            <>
              the key&apos;s name shows what had been claimed at its last
              stamped claim (a name without “% claimed” tells nothing about what
              was paid); it never shows a cancel.
            </>
          ) : stamping === false ? (
            <>
              the owner has turned the stamp off, so a key&apos;s name no longer
              shows what has been claimed since, nor a cancel.
            </>
          ) : (
            <>
              the key itself never shows what was claimed or whether the vesting
              was cancelled.
            </>
          )}{' '}
          {NO_OFFERS}
        </Notice>
      )}

      <Card className='space-y-4'>
        {Boolean(data.error) && (
          <p className='text-xs text-warn'>
            Could not read this vesting again just now: the figures below may be
            out of date.
          </p>
        )}
        <Progress
          total={v.total}
          vested={v.vested}
          claimed={v.claimed}
          refunded={v.refunded}
        />
        {/* The arithmetic, so the figures below add up at a glance:
            claimed is part of vested, not added to it (Sebastian, mainnet
            test). */}
        {!shortfall && (
          <p className='text-xs text-muted'>
            <Amount units={v.vested} decimals={token.decimals} digits={4} />{' '}
            vested ={' '}
            <Amount units={v.claimed} decimals={token.decimals} digits={4} />{' '}
            claimed +{' '}
            <Amount units={v.claimable} decimals={token.decimals} digits={4} />{' '}
            claimable ·{' '}
            {v.cancelledAt ? (
              <>
                <Amount
                  units={v.refunded}
                  decimals={token.decimals}
                  digits={4}
                />{' '}
                returned on cancel
              </>
            ) : (
              <>
                <Amount
                  units={v.total - v.vested}
                  decimals={token.decimals}
                  digits={4}
                />{' '}
                not vested yet
              </>
            )}{' '}
            ({ticker})
          </p>
        )}
        <dl className='grid grid-cols-2 gap-4 sm:grid-cols-4'>
          <Fact label='Vested so far'>
            <Amount
              digits={4}
              units={v.vested}
              decimals={token.decimals}
              ticker={ticker}
            />
          </Fact>
          <Fact label='Claimed'>
            <Amount
              digits={4}
              units={v.claimed}
              decimals={token.decimals}
              ticker={ticker}
            />
          </Fact>
          <Fact label='Claimable now'>
            {shortfall ? (
              <span className='font-semibold text-danger'>
                may pay nothing, see above
              </span>
            ) : (
              <span className='font-semibold'>
                <Amount
                  digits={4}
                  units={v.claimable}
                  decimals={token.decimals}
                  ticker={ticker}
                />
              </span>
            )}
          </Fact>
          <Fact label='Next release'>
            {next &&
            v.schedule.curve.kind === 'linear' &&
            now >= v.schedule.cliff ? (
              // Past the cliff a linear curve releases continuously.
              <>
                every second
                <span className='block text-xs text-muted'>
                  until <When seconds={v.schedule.end} />
                </span>
              </>
            ) : next ? (
              <>
                <When seconds={next[0]} />
                <span className='block text-xs text-muted'>
                  +{' '}
                  <Amount
                    units={next[1]}
                    decimals={token.decimals}
                    ticker={ticker}
                  />
                </span>
              </>
            ) : (
              <span className='text-muted'>
                none, {v.cancelledAt ? 'cancelled' : 'all vested'}
              </span>
            )}
          </Fact>
        </dl>
        {v.cancelledAt !== 0 && (
          <Notice tone='warn'>
            Cancelled on <When seconds={v.cancelledAt} />.{' '}
            <Amount
              units={v.refunded}
              decimals={token.decimals}
              ticker={ticker}
            />{' '}
            {refundRefused ? (
              <>
                was due back to whoever cancelled, but the refund was refused at
                that wallet and went back to the contract. Unless the owners
                have sent it on since, the contract still holds it.{' '}
                <OwnersOnly />{' '}
              </>
            ) : (
              'went back to whoever cancelled; '
            )}
            {v.finalAmount === 0n ? (
              'nothing had vested by then.'
            ) : (
              <>
                <Amount
                  units={v.finalAmount}
                  decimals={token.decimals}
                  ticker={ticker}
                />{' '}
                had vested by then
                {v.finalAmount > v.claimed ? (
                  <>
                    , of which{' '}
                    <Amount
                      units={v.finalAmount - v.claimed}
                      decimals={token.decimals}
                      ticker={ticker}
                    />{' '}
                    is still claimable.
                  </>
                ) : (
                  ' and has been claimed.'
                )}
              </>
            )}
          </Notice>
        )}
        {token.known && <IssuerPowers token={token} />}
        {token.outdated && (
          <Notice tone='warn'>
            It could not be checked what the issuer of {token.ticker} has done
            to it since this page last read it: the network did not answer. A
            pause or a transfer role set since then does not show here.
          </Notice>
        )}
        {(canClaim || holdsCancel) && !action && (
          <div className='flex flex-wrap gap-2'>
            {canClaim && <Button onClick={() => start('claim')}>Claim</Button>}
            {holdsCancel && (
              <Button variant='danger' onClick={() => start('cancel')}>
                Cancel this vesting
              </Button>
            )}
          </div>
        )}
        {action && (
          <PayoutGate
            key={action}
            check={payout.check}
            token={pays}
            action={action}
            retry={payout.retry}
            started={signing.started(address)}
            busy={payout.reading}
            onClose={close}
          >
            {action === 'claim' && (
              <TxPanel
                showPayouts
                sender={address}
                label={`Claim from vesting #${v.id}`}
                summary={
                  <p>
                    Claims what has vested and is not claimed yet
                    {shortfall ? (
                      ', if the contract still holds enough of it,'
                    ) : (
                      <>
                        , about{' '}
                        <Amount
                          units={v.claimable}
                          decimals={token.decimals}
                          ticker={ticker}
                        />{' '}
                        now,
                      </>
                    )}{' '}
                    to this wallet. The claim key comes back to you or is burned
                    if this is the last of it.
                  </p>
                }
                build={buildClaim}
                {...signing.panel(address, 1)}
                onClose={close}
                onFinished={() => data.reload()}
              />
            )}
            {action === 'cancel' && (
              <TxPanel
                showPayouts
                sender={address}
                label={`Cancel vesting #${v.id}`}
                summary={
                  <Notice tone='warn'>
                    Stops vesting #{v.id} at the moment the transaction runs.
                    This cannot be undone. What has vested by then stays the
                    beneficiary&apos;s: about{' '}
                    <Amount
                      units={v.claimable}
                      decimals={token.decimals}
                      ticker={ticker}
                    />{' '}
                    now is still claimable with the claim key
                    {v.claimed > 0n && (
                      <>
                        {' '}
                        (and{' '}
                        <Amount
                          units={v.claimed}
                          decimals={token.decimals}
                          ticker={ticker}
                        />{' '}
                        was claimed before)
                      </>
                    )}
                    . The rest (about{' '}
                    <Amount
                      units={v.total - v.vested}
                      decimals={token.decimals}
                      ticker={ticker}
                    />
                    ) comes back to this wallet. The cancel key is burned.
                  </Notice>
                }
                build={buildCancel}
                {...signing.panel(address, 1)}
                onClose={close}
                onFinished={() => data.reload()}
              />
            )}
          </PayoutGate>
        )}
      </Card>

      <Card className='space-y-4'>
        <h2 className='font-bold'>Schedule</h2>
        <dl className='grid grid-cols-2 gap-4 sm:grid-cols-4'>
          <Fact label='Start'>
            <When seconds={v.schedule.start} />
          </Fact>
          <Fact label='Cliff'>
            {v.schedule.cliff > v.schedule.start ||
            v.schedule.cliffAmount > 0n ? (
              <>
                <When seconds={v.schedule.cliff} />
                {v.schedule.cliffAmount > 0n && (
                  <span className='block text-xs text-muted'>
                    <Amount
                      units={v.schedule.cliffAmount}
                      decimals={token.decimals}
                      ticker={ticker}
                    />{' '}
                    at the cliff
                  </span>
                )}
              </>
            ) : (
              <span className='text-muted'>none</span>
            )}
          </Fact>
          <Fact label='End'>
            <When seconds={v.schedule.end} />
          </Fact>
          <Fact label='Shape'>{describeCurve(v.schedule)}</Fact>
        </dl>
        {token.decimals === undefined ? (
          token.failed ? (
            <div className='flex flex-wrap items-center gap-3 text-sm'>
              <span className='text-muted'>
                The token&apos;s decimals could not be read, so no amounts are
                shown.
              </span>
              <Button variant='secondary' onClick={token.reload}>
                Try again
              </Button>
            </div>
          ) : (
            <Spinner />
          )
        ) : (
          <>
            <ScheduleChart
              schedule={v.schedule}
              total={v.total}
              decimals={token.decimals}
              ticker={ticker}
              now={now}
              cancelledAt={v.cancelledAt}
            />
            <ReleaseTable
              schedule={v.schedule}
              total={v.total}
              decimals={token.decimals}
              ticker={ticker}
              now={now}
              cancelledAt={v.cancelledAt}
            />
          </>
        )}
      </Card>

      <Card className='space-y-3'>
        <h2 className='font-bold'>Keys and people</h2>
        <dl className='grid gap-4 sm:grid-cols-2'>
          <Fact
            label={
              <>
                Claim key{' '}
                <KeyName
                  collection={data.data!.collections.claim}
                  nonce={v.claimNonce}
                />
              </>
            }
          >
            {claimHolder === undefined ? (
              <span className='text-muted'>could not be read right now</span>
            ) : claimHolder === contractAddress ? (
              <Bounced />
            ) : claimHolder ? (
              <AddressText address={claimHolder} />
            ) : v.claimed === v.finalAmount ? (
              <span className='text-muted'>burned: nothing more to claim</span>
            ) : (
              // Not found though the vesting still holds tokens: the API has
              // not indexed a fresh key yet.
              <span className='text-muted'>
                not listed by the API yet; try again in a minute
              </span>
            )}
          </Fact>
          <Fact
            label={
              v.cancelNonce ? (
                <>
                  Cancel key{' '}
                  <KeyName
                    collection={data.data!.collections.cancel}
                    nonce={v.cancelNonce}
                  />
                </>
              ) : (
                'Cancel key'
              )
            }
          >
            {!v.cancelable ? (
              <span className='text-muted'>
                none: this vesting can never be cancelled
              </span>
            ) : cancelHolder === undefined ? (
              <span className='text-muted'>could not be read right now</span>
            ) : cancelHolder === contractAddress ? (
              <Bounced ask />
            ) : cancelHolder ? (
              <AddressText address={cancelHolder} />
            ) : v.cancelledAt !== 0 ? (
              <span className='text-muted'>used</span>
            ) : (
              <span className='text-muted'>
                not listed by the API yet; try again in a minute
              </span>
            )}
          </Fact>
          <Fact label='Created by'>
            <AddressText address={v.creator} />
          </Fact>
          <Fact label='Made for'>
            <AddressText address={v.beneficiary} />
          </Fact>
          <Fact label='Created on'>
            <When seconds={v.createdAt} />
          </Fact>
        </dl>
      </Card>

      <Card>
        <h2 className='mb-3 font-bold'>History</h2>
        {history.error && !history.data ? (
          <div className='flex flex-wrap items-center gap-3 text-sm'>
            <span className='text-muted'>
              Could not read the history right now.
            </span>
            <Button
              variant='secondary'
              onClick={history.reload}
              disabled={history.loading}
            >
              Try again
            </Button>
          </div>
        ) : history.loading && !history.data ? (
          <Spinner />
        ) : history.data && history.data.length > 0 ? (
          <ul className='space-y-2 text-sm'>
            {history.data.map((event) => (
              <li
                key={`${event.txHash}-${event.kind}`}
                className='flex flex-wrap items-center gap-x-3 gap-y-1'
              >
                <When seconds={event.timestamp} className='text-muted' />
                <span className='font-semibold'>
                  {event.kind === 'created'
                    ? 'Created'
                    : event.kind === 'claimed'
                      ? event.refused
                        ? 'Claimed on the books, refused at the wallet'
                        : 'Claimed'
                      : event.refused
                        ? 'Cancelled, refund refused at the wallet'
                        : 'Cancelled, refunded'}
                </span>
                <Amount
                  units={event.amount}
                  decimals={token.decimals}
                  ticker={ticker}
                />
                <span className='text-muted'>by</span>
                <AddressText address={event.address} />
                <ExplorerLink path={`/transactions/${event.txHash}`}>
                  transaction
                </ExplorerLink>
                {event.refused === null && (
                  <span className='text-xs text-muted'>
                    not checked whether it arrived
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className='text-sm text-muted'>No events found.</p>
        )}
      </Card>
    </div>
  );
};
