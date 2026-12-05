import { OwnerFacts, ownerFacts } from 'chain/owner';
import { vesting } from 'chain/vesting';
import { contractAddress, keyCollections, ownerMultisig } from 'config';
import { useAsync } from './useAsync';

// Where the site vouches for the contract, it says what the chain says, not
// what the build's constants say (sixth audit, A6-FRK-01 and A6-FRK-03). Each
// read runs once when the component mounts and goes through the app's cache,
// so the banner and the page that shows the same facts share one read.

export interface KeyCollections {
  claim: string;
  cancel: string;
}

/**
 * The key collections the contract mints from. `shown` is the contract's
 * answer (the build's while it is unread); only `onChain` is the contract's
 * own word.
 */
export const useKeyCollections = (): {
  shown: KeyCollections;
  onChain?: KeyCollections;
  failed: boolean;
} => {
  const { data, error } = useAsync(
    // async: a read that throws at once is a failed read, never a crash.
    async () => (contractAddress ? vesting.collections() : undefined),
    []
  );
  return { shown: data ?? keyCollections, onChain: data, failed: !!error };
};

/**
 * What the chain says about the owner this build names: one wallet, a
 * contract or a multisig with its quorum and board. Undefined while unread,
 * when the read failed (`failed`) and when the build names no owner.
 */
export const useOwnerFacts = (): { facts?: OwnerFacts; failed: boolean } => {
  const { data, error } = useAsync(
    async () => (ownerMultisig ? ownerFacts(ownerMultisig) : undefined),
    []
  );
  return { facts: data, failed: !!error && !data };
};

/** The same addresses, in any order. */
export const sameMembers = (a: string[], b: string[]) =>
  a.length === b.length &&
  new Set(a).size === a.length &&
  a.every((member) => b.includes(member));
