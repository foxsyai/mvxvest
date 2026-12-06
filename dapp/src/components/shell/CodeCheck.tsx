// The contract can be upgraded by its owner multisig, and an upgrade replaces
// the code every Claim signs against. Every page checks that the code and the
// owner are still the ones this build was made for, and says so plainly when
// they are not (red team RT5). It checks again every few minutes and when the
// tab comes back, so a tab left open notices an upgrade, and it says when it
// could not check rather than looking like a check that passed (fourth audit,
// DT-3), also when the checks fail after a first one passed (sixth audit,
// A6-WEB-06).
//
// Once per page load it also reads what the guide states about the owner (one
// wallet or a multisig, its quorum and signers) and the key collections the
// contract mints from. It warns when the chain says otherwise than the build
// (sixth audit, A6-FRK-01 and A6-FRK-03). A build that names a contract but
// no code hash or no owner says that it does not check them (A6-FRK-02).

import { useEffect, useRef } from 'react';
import { api } from 'chain/network';
import { OwnerFacts } from 'chain/owner';
import {
  contractAddress,
  contractCodeHashes,
  keyCollections,
  ownerMultisig,
  ownerQuorum,
  ownerSigners
} from 'config';
import { sameMembers, useAsync, useKeyCollections, useOwnerFacts } from 'hooks';

const RECHECK_MS = 5 * 60_000;

const hexOf = (base64: string) =>
  Array.from(atob(base64), (char) =>
    char.charCodeAt(0).toString(16).padStart(2, '0')
  ).join('');

/**
 * What is wrong with the owner the build names, by what the chain says of it
 * (nothing when all is right). A build that names no quorum and no signers
 * claims no multisig.
 */
const ownerProblems = (facts: OwnerFacts | undefined): string[] => {
  const quorum = ownerQuorum ?? { signatures: 0, signers: 0 };
  const signers = ownerSigners ?? [];
  if (!facts || (quorum.signatures === 0 && signers.length === 0)) return [];
  if (facts.kind === 'wallet')
    return [
      "The vesting contract's owner is one wallet, not a multisig: it can upgrade the contract alone."
    ];
  if (facts.kind === 'contract')
    return [
      "The vesting contract's owner is a contract that does not answer as a multisig."
    ];
  const problems: string[] = [];
  if (
    facts.quorum !== quorum.signatures ||
    facts.board.length !== quorum.signers
  )
    problems.push(
      `The owner multisig asks for ${facts.quorum} of ${facts.board.length} signatures, not the ${quorum.signatures} of ${quorum.signers} named in How it works.`
    );
  if (!sameMembers(facts.board, signers))
    problems.push(
      "The owner multisig's signers are not the ones named in How it works."
    );
  return problems;
};

export const CodeCheck = () => {
  /** When a check last answered, on a clock that never steps back. */
  const answeredAt = useRef<number>();
  const { data, error, reload } = useAsync(async () => {
    if (!contractAddress) return null;
    const account = await api<{ codeHash?: string; ownerAddress?: string }>(
      `/accounts/${contractAddress}`
    );
    answeredAt.current = performance.now();
    return {
      code: account.codeHash ? hexOf(account.codeHash) : '',
      owner: account.ownerAddress ?? ''
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(reload, RECHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);
  const owner = useOwnerFacts();
  const collections = useKeyCollections();

  // A network without a contract yet: nothing to check.
  if (!contractAddress) return null;
  const knowsCode = contractCodeHashes.length > 0;
  const knowsOwner = ownerMultisig !== '';
  const codeChanged =
    knowsCode &&
    Boolean(data?.code) &&
    !contractCodeHashes.includes(data!.code);
  const ownerChanged =
    knowsOwner && Boolean(data?.owner) && data!.owner !== ownerMultisig;
  const onChain = collections.onChain;
  const collectionsDiffer =
    Boolean(onChain && keyCollections) &&
    (onChain!.claim !== keyCollections.claim ||
      onChain!.cancel !== keyCollections.cancel);
  // What is known to have changed comes first.
  const changes = [
    ...(codeChanged
      ? [
          "The vesting contract's code is not the one this site was built for: it was upgraded to code this site does not know."
        ]
      : []),
    ...(ownerChanged
      ? [
          "The vesting contract's owner is no longer the multisig named in How it works."
        ]
      : ownerProblems(owner.facts)),
    ...(collectionsDiffer
      ? [
          'The key collections the vesting contract mints from are not the ones this site was built for.'
        ]
      : [])
  ];
  if (changes.length > 0)
    return (
      <div
        role='alert'
        className='bg-danger-soft px-4 py-2 text-center text-sm font-semibold text-danger'
      >
        {changes.join(' ')} Do not sign anything until mvxvest.io explains the
        change.
      </div>
    );

  // No answer at all or none for two checks: the checks since have failed.
  // An upgrade since then would go unseen.
  const unanswered =
    Boolean(error) &&
    (!data ||
      answeredAt.current === undefined ||
      performance.now() - answeredAt.current > 2 * RECHECK_MS);
  // An answer without the code or the owner checks nothing: changeOwnerAddress
  // moves the owner without touching the code (fifth audit, DAPP-2).
  const unread =
    unanswered ||
    (knowsCode && data?.code === '') ||
    (knowsOwner && data?.owner === '');
  const unchecked = [
    ...(knowsCode ? [] : ['code hash']),
    ...(knowsOwner ? [] : ['owner'])
  ];
  if (!unread && unchecked.length === 0) return null;
  return (
    <div
      role='status'
      className='bg-warn-soft px-4 py-1.5 text-center text-xs text-ink'
    >
      {unread &&
        "The vesting contract's code and owner could not be checked right now; they are checked again in a few minutes."}
      {unread && unchecked.length > 0 && ' '}
      {unchecked.length > 0 &&
        `This site was built without the vesting contract's ${unchecked.join(' and ')} to compare with, so ${unchecked.length > 1 ? 'they are' : 'it is'} not checked.`}
    </div>
  );
};
