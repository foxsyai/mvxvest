// Advisories published on the evening of 22 Dec 2026, after that day's
// scheduled audit passed. `pnpm audit --prod --audit-level=high` lists four
// highs in what ships, so CI and deploy.sh refuse until they are closed:
//
//  - axios 1.20.0 (the app's own dependency, and sdk-core's):
//    GHSA-6746-99mh-37fc, an uncaught exception in fetch signal cleanup once
//    Object.prototype is polluted. Fixed in 1.21.0.
//  - es-toolkit 1.44.0 under WalletConnect's core: GHSA-mc5p-3gj7-h877, the
//    `compat` template() compiles attacker controlled options into code.
//    WalletConnect never calls it. Fixed in 1.53.1.
//  - domutils 3.2.2 under htmlparser2: GHSA-42h4-gpjh-8xhf and
//    GHSA-67qx-9g9r-35qr, CPU and memory use on crafted documents. The audit
//    passed over both until 24 Dec 2026, when the packages that brought it in
//    left the tree: advisories_2026-12-24_unused_parsers.test.ts.
//
// Expected once fixed: axios and es-toolkit raised by overrides in
// pnpm-workspace.yaml (axios also in package.json).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const lock = readFileSync(join(__dirname, '../../pnpm-lock.yaml'), 'utf8');

/** Every locked version of a package, as [major, minor, patch]. */
const versionsOf = (name: string): number[][] =>
  [
    ...lock.matchAll(new RegExp(`^  ${name}@(\\d+)\\.(\\d+)\\.(\\d+):`, 'gm'))
  ].map((match) => match.slice(1, 4).map(Number));

const atLeast = (version: number[], min: number[]) =>
  version[0] !== min[0]
    ? version[0] > min[0]
    : version[1] !== min[1]
      ? version[1] > min[1]
      : version[2] >= min[2];

const unpatched = (name: string, min: number[]) => {
  const versions = versionsOf(name);
  expect(versions.length).toBeGreaterThan(0);
  return versions
    .filter((version) => !atLeast(version, min))
    .map((version) => version.join('.'));
};

describe('advisories of 22 Dec 2026 in the locked dependencies', () => {
  it('axios is at least 1.21.0 (GHSA-6746-99mh-37fc)', () => {
    expect(unpatched('axios', [1, 21, 0])).toEqual([]);
  });

  it('es-toolkit is at least 1.53.1 (GHSA-mc5p-3gj7-h877)', () => {
    expect(unpatched('es-toolkit', [1, 53, 1])).toEqual([]);
  });
});
