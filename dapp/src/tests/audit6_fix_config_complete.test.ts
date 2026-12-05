// Sixth audit, fix of A6-FRK-02 (and the constants A6-FRK-01 and A6-FRK-05
// added): a network config that names a contract names everything the site
// checks it against. CI and deploy.sh run this suite, so a build of such a
// config is refused before it ships: an empty list of code hashes or an empty
// owner used to switch the banner off without a word.
//
// A network with no contract yet (testnet today) names nothing else either.

import { Address } from '@multiversx/sdk-core';
import * as devnet from 'config/config.devnet';
import * as mainnet from 'config/config.mainnet';
import * as testnet from 'config/config.testnet';

const NETWORKS = { mainnet, devnet, testnet };
const COLLECTION = /^[A-Z0-9]{3,10}-[0-9a-f]{6}$/;

const isAddress = (value: string) => {
  try {
    return Address.newFromBech32(value).toBech32() === value;
  } catch {
    return false;
  }
};

describe.each(Object.entries(NETWORKS))('the %s config', (_name, config) => {
  if (!config.contractAddress) {
    it('names no contract, so nothing to check it against', () => {
      expect(config.contractCodeHashes).toEqual([]);
      expect(config.ownerMultisig).toBe('');
      expect(config.ownerSigners).toEqual([]);
    });
    return;
  }

  it('names a contract', () => {
    expect(isAddress(config.contractAddress)).toBe(true);
    expect(
      Address.newFromBech32(config.contractAddress).isSmartContract()
    ).toBe(true);
  });

  it('lists the code hashes every page compares the contract with', () => {
    expect(config.contractCodeHashes.length).toBeGreaterThan(0);
    for (const hash of config.contractCodeHashes)
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('names the owner every page compares the contract with', () => {
    expect(isAddress(config.ownerMultisig)).toBe(true);
  });

  it("names a multisig owner's quorum and signers; nothing for a wallet", () => {
    const { ownerQuorum, ownerSigners } = config;
    if (!Address.newFromBech32(config.ownerMultisig).isSmartContract()) {
      expect(ownerQuorum).toEqual({ signatures: 0, signers: 0 });
      expect(ownerSigners).toEqual([]);
      return;
    }
    expect(ownerSigners.length).toBe(ownerQuorum.signers);
    expect(new Set(ownerSigners).size).toBe(ownerSigners.length);
    expect(ownerSigners.every(isAddress)).toBe(true);
    expect(ownerQuorum.signatures).toBeGreaterThanOrEqual(1);
    expect(ownerQuorum.signatures).toBeLessThanOrEqual(ownerQuorum.signers);
  });

  it('names both key collections', () => {
    expect(config.keyCollections.claim).toMatch(COLLECTION);
    expect(config.keyCollections.cancel).toMatch(COLLECTION);
    expect(config.keyCollections.claim).not.toBe(config.keyCollections.cancel);
  });

  it('names the address it is served from', () => {
    // Without it, every page says it is a copy (A6-FRK-05).
    expect(config.siteHost).toMatch(/^[a-z0-9.-]+\.[a-z]{2,}$/);
  });
});
