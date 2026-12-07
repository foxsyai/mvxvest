/**
 * @jest-environment node
 */
// MetaMask signs for MultiversX through the MultiversX Snap, and sdk-dapp talks
// to the Snap through a page it frames: the network's iframeWalletAddress,
// https://snap.multiversx.com on mainnet and https://devnet-snap.multiversx.com
// on devnet. The content policy refused that frame, so MetaMask would hang on
// "Requesting Connection" (mvxsafe, ops audit OPS-09, 7 Oct 2026).
//
// Each host's policy admits exactly its own network's Snap page in frame-src,
// read here from sdk-dapp's own network table, so a Snap that moves fails this
// test instead of the sign-in. Nothing else is framed: the policy keeps
// WalletConnect's two verify pages and adds one origin. The page carries the
// same policy (src/contentPolicy.ts writes it from the nginx file).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fallbackNetworkConfigurations } from '@multiversx/sdk-dapp/out/constants/network.constants';
import { pagePolicy } from '../contentPolicy';

const nginx = readFileSync(
  join(__dirname, '../../../scripts/server/nginx-mvxvest.io.conf'),
  'utf8'
);

const SITES = [
  { host: 'mvxvest.io', network: 'mainnet', other: 'devnet' },
  { host: 'devnet.mvxvest.io', network: 'devnet', other: 'mainnet' }
] as const;

const snapOf = (network: 'mainnet' | 'devnet') =>
  fallbackNetworkConfigurations[network].iframeWalletAddress;

const frameSources = (host: string) =>
  (
    pagePolicy(nginx, host)
      .split('; ')
      .find((directive) => directive.startsWith('frame-src ')) ?? ''
  )
    .split(' ')
    .slice(1);

describe("Each site's policy frames its own network's MetaMask Snap page", () => {
  it('sdk-dapp names the two Snap pages this policy is written for', () => {
    expect(snapOf('mainnet')).toBe('https://snap.multiversx.com');
    expect(snapOf('devnet')).toBe('https://devnet-snap.multiversx.com');
  });

  for (const { host, network, other } of SITES) {
    it(`${host}: WalletConnect's two verify pages and the ${network} Snap page, nothing else`, () => {
      expect(frameSources(host).sort()).toEqual(
        [
          'https://verify.walletconnect.com',
          'https://verify.walletconnect.org',
          snapOf(network)
        ].sort()
      );
    });

    it(`${host}: never the ${other} Snap page`, () => {
      expect(frameSources(host)).not.toContain(snapOf(other));
    });
  }
});
