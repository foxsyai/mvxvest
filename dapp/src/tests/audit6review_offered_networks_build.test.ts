/**
 * @jest-environment node
 */
// Review of the sixth audit's fixes (PR #20): every network the scripts offer
// must build.
//
// The build writes the content policy of its network's host into the page and
// refuses a network nginx serves no host for (A6-FRK-07). package.json still
// offered `pnpm build-testnet` and `pnpm start-testnet`, and deploy.sh still
// took `./deploy.sh testnet`, although no host serves testnet: each always
// failed. Whatever the scripts offer, the build must be able to make.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { contentPolicy } from '../contentPolicy';

const dapp = join(__dirname, '../..');
const nginxFile = join(dapp, '../scripts/server/nginx-mvxvest.io.conf');
const page = readFileSync(join(dapp, 'index.html'), 'utf8');

/** Networks package.json has a build, start or config script for. */
const offeredByPackage = (): string[] => {
  const { scripts } = JSON.parse(
    readFileSync(join(dapp, 'package.json'), 'utf8')
  ) as { scripts: Record<string, string> };
  const found = new Set<string>();
  for (const name of Object.keys(scripts)) {
    const match = name.match(/^(?:build|start|copy)-([a-z]+?)(?:-config)?$/);
    if (match) found.add(match[1]);
  }
  return [...found].sort();
};

/** Networks deploy.sh accepts as its first argument. */
const offeredByDeploy = (): string[] => {
  const script = readFileSync(join(dapp, 'deploy.sh'), 'utf8');
  const accepted = script.match(/^case "\$NETWORK" in\n\s+([a-z|]+)\) ;;/m);
  if (!accepted)
    throw new Error('deploy.sh: the case that names the networks moved');
  return accepted[1].split('|').sort();
};

const builds = (network: string) => {
  const hook = (contentPolicy(network, nginxFile) as Plugin)
    .transformIndexHtml as (html: string) => string;
  return hook(page);
};

describe('every network the scripts offer can be built', () => {
  it('control: the two real sites build, and a network with no host is refused', () => {
    expect(builds('mainnet')).toContain('Content-Security-Policy');
    expect(builds('devnet')).toContain('Content-Security-Policy');
    expect(() => builds('nowhere')).toThrow(/nowhere/);
  });

  it('package.json offers only networks the build can make', () => {
    const offered = offeredByPackage();
    expect(offered).toEqual(expect.arrayContaining(['devnet', 'mainnet']));
    for (const network of offered) expect(() => builds(network)).not.toThrow();
  });

  it('deploy.sh accepts only networks the build can make', () => {
    const offered = offeredByDeploy();
    expect(offered).toEqual(expect.arrayContaining(['devnet', 'mainnet']));
    for (const network of offered) expect(() => builds(network)).not.toThrow();
  });
});
