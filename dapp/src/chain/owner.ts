// Who controls the vesting contract, as the chain says it: whether its owner is
// one wallet or a contract; for a multisig, its quorum and board. The guide
// states them and the banner compares them with the build from these reads, not
// from the config's constants (sixth audit, A6-FRK-01).

import { Address, SmartContractQuery } from '@multiversx/sdk-core';
import { cached, isTransient, networkProvider } from './network';

export type OwnerFacts =
  /** A wallet: whoever holds its key can upgrade the contract alone. */
  | { kind: 'wallet' }
  /** A contract that does not answer the multisig's views. */
  | { kind: 'contract' }
  /** A multisig: `quorum` of the `board`'s signatures carry an action. */
  | { kind: 'multisig'; quorum: number; board: string[] };

/** One view of `owner`, behind the app's queue and cache. */
const view = (owner: Address, fn: string) =>
  cached(`query:${owner.toBech32()}:${fn}:[]`, async () => {
    const answer = await networkProvider.queryContract(
      new SmartContractQuery({ contract: owner, function: fn, arguments: [] })
    );
    if (answer.returnCode !== 'ok')
      throw new Error(`${fn}: ${answer.returnCode} ${answer.returnMessage}`);
    return answer.returnDataParts.map((part) => Uint8Array.from(part));
  });

/** A view's number: big-endian bytes, none for zero. */
const numberOf = (part: Uint8Array | undefined) =>
  Number(
    Array.from(part ?? []).reduce((sum, byte) => sum * 256n + BigInt(byte), 0n)
  );

/**
 * What the chain says about `owner`. A contract's address tells it apart from
 * a wallet's, so a wallet costs no read; a contract is asked the views the
 * owner's tools use (scripts/src/multisig.ts). Throws when the chain did not
 * answer, so a failed read is never taken for an answer.
 */
export const ownerFacts = async (owner: string): Promise<OwnerFacts> => {
  const address = Address.newFromBech32(owner);
  if (!address.isSmartContract()) return { kind: 'wallet' };
  try {
    const [[quorum], [count], members] = await Promise.all([
      view(address, 'getQuorum'),
      view(address, 'getNumBoardMembers'),
      view(address, 'getAllBoardMembers')
    ]);
    const board = members.map((member) => new Address(member).toBech32());
    if (numberOf(count) !== board.length)
      throw new Error(
        `${owner} counts ${numberOf(count)} board members and lists ${board.length}`
      );
    return { kind: 'multisig', quorum: numberOf(quorum), board };
  } catch (failure) {
    // The contract's own "no such view": it is not a multisig.
    if (!isTransient(failure)) return { kind: 'contract' };
    throw failure;
  }
};
