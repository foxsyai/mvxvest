// Sixth audit, WEB (A6-WEB-01): the gate that guards every deploy is closed.
//
// `pnpm audit --prod --audit-level=high` is a step of dapp/deploy.sh and of
// CI's dapp job. Since 1 December 2026 it finds four high advisories in the
// locked production dependencies and exits 1:
//
//  - react-router 7.18.4 under react-router-dom: GHSA-2rq8-3rm6-2w8f and
//    GHSA-qhgm-jj2j-75wj, both fixed in 7.18.5. They name the Framework and
//    RSC modes (a server that renders, a decoder of server data). The site is
//    a data router in the browser with no loader: the build has no trace of
//    the decoder.
//  - ws 8.21.0 under engine.io-client and ws 7.5.11 under WalletConnect's
//    JSON-RPC connection: GHSA-37g9-w4hg-h9qr, fixed in 8.23.0 and 7.5.14.
//    ws is the Node client: in the browser both packages use the browser's
//    own WebSocket.
//
// So no visitor is exposed. What is exposed is the release path: deploy.sh
// refuses every deploy while the gate is red, and the incident runbook's
// first site step (list both code hashes, then deploy) is refused with it.
// A fix for something urgent would first wait for a dependency change.
//
// Expected once fixed: react-router-dom raised to a release that locks
// react-router 7.18.5 or later, and two overrides in pnpm-workspace.yaml,
// `ws@>=8.0.0 <8.23.0: 8.23.0` and `ws@>=7.0.0 <7.5.14: 7.5.14`.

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

/** The locked versions of `name` (of one major, if given) below `min`. */
const unpatched = (name: string, min: number[], major?: number) => {
  const versions = versionsOf(name).filter(
    (version) => major === undefined || version[0] === major
  );
  if (major === undefined) expect(versions.length).toBeGreaterThan(0);
  return versions
    .filter((version) => !atLeast(version, min))
    .map((version) => version.join('.'));
};

describe('audit 6, WEB: high advisories in the locked dependencies', () => {
  // The control: what the fifth audit raised still holds.
  it('follow-redirects and qs are still at the fifth audit’s versions', () => {
    expect(unpatched('follow-redirects', [1, 16, 2])).toEqual([]);
    expect(unpatched('qs', [6, 16, 1])).toEqual([]);
  });

  it('react-router is at least 7.18.5 (GHSA-2rq8-3rm6-2w8f, GHSA-qhgm-jj2j-75wj)', () => {
    expect(unpatched('react-router', [7, 18, 5])).toEqual([]);
  });

  it('ws 8 is at least 8.23.0 (GHSA-37g9-w4hg-h9qr)', () => {
    expect(unpatched('ws', [8, 23, 0], 8)).toEqual([]);
  });

  it('ws 7 is at least 7.5.14 (GHSA-37g9-w4hg-h9qr)', () => {
    expect(unpatched('ws', [7, 5, 14], 7)).toEqual([]);
  });
});
