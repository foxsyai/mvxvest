// Advisory published on the evening of 23 Dec 2026 (Dependabot alerts 40 and
// 41): axios 1.21.1, the app's own dependency and sdk-core's, has
// GHSA-26pv-57r2-4g6r (medium). With a baseURL of nothing but slashes, a path
// that starts with a backslash or a tab leaves for another host, with the
// default headers. Fixed in 1.22.0.
//
// The site never passes such a baseURL: it and the MultiversX packages build
// full https addresses. The audit gate asks for high, so nothing refuses; the
// raise costs nothing and closes the alerts.
//
// Expected once fixed: axios raised in package.json and by the override in
// pnpm-workspace.yaml, one version for every package that asks for it.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const lock = readFileSync(join(__dirname, '../../pnpm-lock.yaml'), 'utf8');

describe('the axios advisory of 23 Dec 2026 in the locked dependencies', () => {
  it('one axios is locked, at least 1.22.0 (GHSA-26pv-57r2-4g6r)', () => {
    const versions = [
      ...lock
        .slice(lock.indexOf('\npackages:\n'), lock.indexOf('\nsnapshots:\n'))
        .matchAll(/^  axios@(\d+)\.(\d+)\.(\d+):/gm)
    ].map((match) => match.slice(1, 4).map(Number));

    expect(versions).toHaveLength(1);
    const [major, minor] = versions[0];
    expect(major).toBe(1);
    expect(minor).toBeGreaterThanOrEqual(22);
  });
});
