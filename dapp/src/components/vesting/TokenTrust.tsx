// What a reader must know about a token before trusting a vesting of it: which
// token it really is, and what its issuer can still do to it. Neither is
// mvxvest's to change; both are the token's own settings.

import { ReactNode } from 'react';
import type { TokenInfo } from 'chain/reads';
import { AddressText, Amount, Info, Notice } from 'components/ui';

/**
 * The identifier, and "unverified" when the token has no registered assets:
 * anyone can issue a "FOXSY-abc123" whose ticker reads exactly like the real
 * FOXSY's (red team RT2).
 */
export const TokenId = ({
  token,
  className = ''
}: {
  token: Pick<TokenInfo, 'identifier' | 'verified'>;
  className?: string;
}) =>
  token.identifier === 'EGLD-000000' ? null : (
    <span
      className={`text-xs ${token.verified === false ? 'font-semibold text-warn' : 'text-muted'} ${className}`}
    >
      {token.verified === false
        ? `${token.identifier} · unverified`
        : token.identifier}
    </span>
  );

const join = (parts: string[]) =>
  parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

/** What the issuer can do, in words; empty when it can do nothing. */
export const issuerPowers = (token: Omit<TokenInfo, 'decimals'>): string[] => {
  const powers: string[] = [];
  if (token.canPause) powers.push('pause all its transfers');
  if (token.canFreeze) powers.push('freeze any balance of it');
  if (token.canWipe) powers.push('wipe a frozen balance');
  if (token.canAddSpecialRoles) {
    // What these two roles do, whatever else the token's flags say: canMint
    // off is only the old global mint (fifth audit, VSD-02).
    powers.push('let any address, itself included, mint any amount of it');
    powers.push(
      'stop every transfer of it, this contract’s payouts included, except to or from an address given a transfer role'
    );
  }
  if (token.canUpgrade) {
    const off = [
      !token.canPause && 'pausing',
      !token.canFreeze && 'freezing',
      !token.canWipe && 'wiping',
      !token.canAddSpecialRoles && 'new roles'
    ].filter(Boolean) as string[];
    powers.push(
      `change ${powers.length > 0 ? 'these' : 'its'} settings${off.length > 0 ? `, turning on ${join(off)}` : ''}`
    );
  }
  return powers;
};

/** Says that what the issuer did to a token is from an earlier read. */
export const IssuerUnread = ({
  token
}: {
  token: { ticker: string; outdated: boolean };
}) =>
  token.outdated ? (
    <Notice tone='warn'>
      It could not be checked what the issuer of {token.ticker} has done to it
      since this page last read it: the network did not answer. A pause or a
      transfer role set since then does not show here.
    </Notice>
  ) : null;

/**
 * The contract's own answer that it holds less of a token than it owes, in
 * place of figures that would read as a lock or as money ready to claim
 * (fifth audit, RT-3). A failed read says so.
 */
export const ShortfallNotice = ({
  shortfall,
  failed,
  decimals,
  ticker,
  children
}: {
  shortfall?: bigint;
  failed: boolean;
  decimals?: number;
  ticker: string;
  /** What this page's reader should do about it. */
  children?: ReactNode;
}) =>
  shortfall ? (
    <Notice tone='danger'>
      <p className='font-semibold'>
        The contract no longer holds all it owes of {ticker}: it holds{' '}
        <Amount units={shortfall} decimals={decimals} ticker={ticker} /> less
        than it owes.
        <Info label='How this can happen'>
          A token&apos;s issuer can freeze the contract&apos;s balance and wipe
          it. That is a setting of the token itself: the contract cannot prevent
          it. Claims and cancels of this token can fail until the balance is
          made good.
        </Info>
      </p>
      {children}
    </Notice>
  ) : failed ? (
    <Notice tone='warn'>
      It could not be checked whether the contract still holds all it owes of{' '}
      {ticker}: the network did not answer. The figures here are the
      contract&apos;s books, not its balance.
    </Notice>
  ) : null;

/**
 * The issuer's powers over the token, which the contract cannot prevent: a
 * "cannot be cancelled" vesting of a token its issuer can pause or wipe is
 * only as safe as that issuer (red team RT4).
 */
export const IssuerPowers = ({
  token
}: {
  token: Omit<TokenInfo, 'decimals'>;
}) => {
  const powers = issuerPowers(token);
  if (
    !token.isPaused &&
    !token.transferRole &&
    !token.mintRole &&
    powers.length === 0
  )
    return null;
  return (
    <Notice tone={token.isPaused || token.transferRole ? 'danger' : 'warn'}>
      {token.isPaused && (
        <p className='font-semibold'>
          {token.ticker} is paused by its issuer: no claim or cancel of it can
          go through until it is unpaused.
        </p>
      )}
      {token.transferRole && (
        <p className='font-semibold'>
          {token.ticker} has a transfer role set: only the addresses its issuer
          chose can move it, which can stop this contract from paying.
        </p>
      )}
      {token.mintRole && (
        <p>
          {token.ticker} has a mint role set, so the supply behind a vesting can
          grow:{' '}
          {(token.mintRoleHolders ?? []).length === 0
            ? 'an address its issuer chose holds it and can mint any amount'
            : (token.mintRoleHolders ?? []).map((holder, i) => (
                <span key={`${holder.address}-${i}`}>
                  {i > 0 && '; '}
                  {holder.address ? (
                    <>
                      {holder.contract ? 'the smart contract' : 'the address'}{' '}
                      <AddressText address={holder.address} />
                    </>
                  ) : (
                    'an address'
                  )}{' '}
                  {holder.contract
                    ? 'holds it and mints as much as its code allows'
                    : 'holds it and can mint any amount'}
                </span>
              ))}
          .
        </p>
      )}
      {powers.length > 0 && (
        <p>
          The issuer of {token.ticker}
          {token.owner && (
            <>
              {' '}
              (<AddressText address={token.owner} />)
            </>
          )}{' '}
          can {join(powers)}.
          <Info label='What the issuer can do'>
            These are settings of the token itself, not of mvxvest: the contract
            cannot prevent them. While a token is paused, claims and cancels of
            it wait. A frozen balance cannot move; a wiped one is gone. A wallet
            with a mint role mints what it likes; a smart contract with one
            mints what its code allows. Either way the supply behind a vesting
            can grow. Once one address holds a transfer role, every transfer not
            to or from such an address stops, for everyone, until the last one
            is removed. Many large tokens keep some of these powers: what
            matters is who holds them.
          </Info>
        </p>
      )}
    </Notice>
  );
};
