/**
 * @jest-environment node
 */
// sdk-dapp's own sign window (Ledger, MetaMask) shows the key a claim or a
// cancel sends, with the picture the network's API gives for it:
// media[0].thumbnailUrl. The API serves those pictures from its own media
// host, https://media.multiversx.com on mainnet and
// https://devnet-media.multiversx.com on devnet (read from the API on
// 7 Dec 2026 for a key of each network's collection). The content policy's
// img-src allowed neither, so the picture stayed blank (the MetaMask check on
// devnet, 7 Dec 2026). The window still named the key.
//
// Each host's policy admits its own network's media host for pictures and
// keeps what it had: the site, data: pictures, media.elrond.com and the tools
// host that serves token logos. Never the other network's media host. The page
// carries the same policy (src/contentPolicy.ts writes it from the nginx file).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagePolicy } from '../contentPolicy';

const nginx = readFileSync(
  join(__dirname, '../../../scripts/server/nginx-mvxvest.io.conf'),
  'utf8'
);

const MEDIA = {
  mainnet: 'https://media.multiversx.com',
  devnet: 'https://devnet-media.multiversx.com'
} as const;

const SITES = [
  { host: 'mvxvest.io', network: 'mainnet', other: 'devnet' },
  { host: 'devnet.mvxvest.io', network: 'devnet', other: 'mainnet' }
] as const;

const imageSources = (host: string) =>
  (
    pagePolicy(nginx, host)
      .split('; ')
      .find((directive) => directive.startsWith('img-src ')) ?? ''
  )
    .split(' ')
    .slice(1);

describe("Each site's policy shows its own network's key pictures", () => {
  for (const { host, network, other } of SITES) {
    it(`${host}: the site, data:, the old media host, tools and the ${network} media host, nothing else`, () => {
      expect(imageSources(host).sort()).toEqual(
        [
          "'self'",
          'data:',
          'https://media.elrond.com',
          'https://tools.multiversx.com',
          MEDIA[network]
        ].sort()
      );
    });

    it(`${host}: never the ${other} media host`, () => {
      expect(imageSources(host)).not.toContain(MEDIA[other]);
    });
  }
});
