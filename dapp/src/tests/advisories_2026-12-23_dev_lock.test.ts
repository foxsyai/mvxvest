// Advisories that the full audit lists on 23 Dec 2026 and the scheduled one
// does not: `pnpm audit --prod --audit-level=high` sees only highs in what
// ships, so these sat in the tools that build and test the site, or are
// moderate and low in what ships. Dependabot's first scan of the repository
// (23 Dec 2026) listed them.
//
// Build and test tools, never in the bundle:
//
//  - cross-spawn 7.0.6 (under the eslint and jest tooling): GHSA-ghv9-86vm-4v8m
//    (critical), GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f, command and
//    argument injection on Windows. Fixed in 7.1.1.
//  - js-yaml 3.15.0 and 4.3.0: GHSA-5p4m-2wfm-xmqj and GHSA-2883-xcg3-v3hh, CPU
//    use on crafted documents. Fixed in 3.15.2 and 4.3.2.
//  - browserslist 4.28.6: GHSA-73wf-gq98-2v4g and GHSA-c83g-rgw3-j3cx, through
//    custom stats files and many distinct queries. Fixed in 4.28.7. Its data,
//    baseline-browser-mapping 2.10.43: GHSA-w5vr-8v7q-w6rv. Fixed in 2.11.0.
//  - brace-expansion 1.1.16 (under minimatch 3): five advisories of CPU and
//    memory use on crafted patterns, the last fixed in 1.1.21.
//  - minimatch 10.2.5 (typescript-estree, and ts-morph for sdk-dapp-ui's
//    rendering on a server): GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4.
//    Fixed only in 11, which the newest typescript-estree and ts-morph already
//    take. Both call no more than `minimatch(path, pattern)`, which 11 keeps.
//  - semver 7.8.5: GHSA-rfgr-cjwv-66j6, ReDoS in range parsing. Fixed in
//    7.8.6.
//
// In what ships:
//
//  - protobufjs 7.6.5 (the app's own dependency, for sdk-core):
//    GHSA-vr58-973w-rrxh and GHSA-85hq-9rm8-3w8q, on decoding malformed input.
//    Fixed in 7.6.6.
//  - semver 7.7.3 under the Ledger devices package: the same GHSA-rfgr.
//
// Left as they are, each guarded below so a change of path brings it back:
//
//  - uuid 8.3.2, pinned exactly by sdk-core 15: GHSA-w5hq-g745-h8pq, in v3, v5
//    and v6 when given a buffer. sdk-core calls v4 alone. Fixed only in 11;
//    sdk-core 16 drops uuid.
//  - parse5 7.3.0 under jsdom 20, which runs the tests: GHSA-wp8c-jm64-5g84.
//    Fixed only in 8, an ES module alone, and the newest jest test
//    environment still takes jsdom 26 with parse5 7.
//  - elliptic 6.6.1 under the crypto polyfill: GHSA-848j-6mx2-7j84 (low), with
//    no fixed release.
//  - semver 6.3.1 under babel, eslint plugins and istanbul: the same
//    GHSA-rfgr, fixed in 6.3.2. It follows in a change of its own: here three
//    versions become two, and scripts/ci/lockfile_versions.py pairs new and gone
//    versions from the highest down, so it would read 7.7.3 as going back to
//    6.3.2.
//
// Expected once fixed: protobufjs raised in package.json and overrides in
// pnpm-workspace.yaml for the rest.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const lock = readFileSync(join(__dirname, '../../pnpm-lock.yaml'), 'utf8');

type Version = [number, number, number];

/** Every locked version of a package. */
const versionsOf = (name: string): Version[] =>
  [
    ...new Set(
      [
        ...lock.matchAll(new RegExp(`^  ${name}@(\\d+\\.\\d+\\.\\d+):`, 'gm'))
      ].map((match) => match[1])
    )
  ].map((version) => version.split('.').map(Number) as Version);

const below = (a: Version, b: Version) =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

/** The locked versions of a package inside any of the ranges [from, to). */
const lockedIn = (name: string, ranges: [Version, Version][]) => {
  const versions = versionsOf(name);
  expect(versions.length).toBeGreaterThan(0);
  return versions
    .filter((version) =>
      ranges.some(([from, to]) => !below(version, from) && below(version, to))
    )
    .map((version) => version.join('.'));
};

/**
 * The packages whose locked dependencies name `name`, from the snapshots; with
 * `version`, only those whose version of it starts so.
 */
const dependentsOf = (name: string, version = ''): string[] => {
  const snapshots = lock.slice(lock.indexOf('\nsnapshots:\n'));
  const at = version.replace(/\./g, '\\.');
  return snapshots
    .split(/\n(?=  \S)/)
    .filter((block) => new RegExp(`^      ${name}: ${at}`, 'm').test(block))
    .map((block) =>
      block
        .trim()
        .split(/\n/)[0]
        .replace(/^'|'?:$/g, '')
    );
};

/** A snapshot key's package name and version, without its peers. */
const nameAndVersion = (key: string) => key.replace(/\(.*$/, '');
const nameOf = (key: string) => nameAndVersion(key).replace(/(.)@.*$/, '$1');

const ZERO: Version = [0, 0, 0];

describe('advisories of 23 Dec 2026 in the locked dependencies', () => {
  it('cross-spawn is outside GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f', () => {
    expect(
      lockedIn('cross-spawn', [
        [ZERO, [6, 0, 8]],
        [
          [7, 0, 0],
          [7, 1, 1]
        ]
      ])
    ).toEqual([]);
  });

  it('js-yaml is outside GHSA-5p4m-2wfm-xmqj and GHSA-2883-xcg3-v3hh', () => {
    expect(
      lockedIn('js-yaml', [
        [
          [3, 0, 0],
          [3, 15, 2]
        ],
        [
          [4, 0, 0],
          [4, 3, 2]
        ]
      ])
    ).toEqual([]);
  });

  it('browserslist is outside GHSA-73wf-gq98-2v4g and GHSA-c83g-rgw3-j3cx', () => {
    expect(lockedIn('browserslist', [[ZERO, [4, 28, 7]]])).toEqual([]);
  });

  it('baseline-browser-mapping is outside GHSA-w5vr-8v7q-w6rv', () => {
    expect(
      lockedIn('baseline-browser-mapping', [
        [
          [2, 0, 0],
          [2, 11, 0]
        ]
      ])
    ).toEqual([]);
  });

  it('brace-expansion is outside its five advisories of 2026', () => {
    // GHSA-mh99-v99m-4gvg, GHSA-rgw5-rvv9-x895, GHSA-6j4f-fj2g-mc7p,
    // GHSA-qhr7-859c-m2p7 and GHSA-q2hr-2g5m-vwhr, each fixed on four lines.
    expect(
      lockedIn('brace-expansion', [
        [ZERO, [1, 1, 21]],
        [
          [2, 0, 0],
          [2, 1, 7]
        ],
        [
          [3, 0, 0],
          [3, 0, 9]
        ],
        [
          [4, 0, 0],
          [5, 0, 12]
        ]
      ])
    ).toEqual([]);
  });

  it('minimatch is outside GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4', () => {
    expect(
      lockedIn('minimatch', [
        [
          [7, 0, 0],
          [11, 0, 8]
        ]
      ])
    ).toEqual([]);
  });

  it('semver, but for 6, is outside GHSA-rfgr-cjwv-66j6', () => {
    expect(
      lockedIn('semver', [
        [ZERO, [5, 7, 3]],
        [
          [7, 0, 0],
          [7, 8, 6]
        ]
      ])
    ).toEqual([]);
  });

  it('protobufjs is outside GHSA-vr58-973w-rrxh and GHSA-85hq-9rm8-3w8q', () => {
    expect(
      lockedIn('protobufjs', [
        [ZERO, [7, 6, 6]],
        [
          [8, 0, 0],
          [8, 8, 0]
        ]
      ])
    ).toEqual([]);
  });
});

describe('advisories of 23 Dec 2026 left as they are', () => {
  it('a uuid under 11.1.1 comes in only through sdk-core 15.4.1, which calls v4 alone', () => {
    if (versionsOf('uuid').some((version) => below(version, [11, 1, 1]))) {
      expect(dependentsOf('uuid').map(nameAndVersion)).toEqual([
        '@multiversx/sdk-core@15.4.1'
      ]);
    }
  });

  it('parse5 comes in only through jsdom, which runs the tests', () => {
    expect(dependentsOf('parse5').map(nameOf)).toEqual([
      '@types/jsdom',
      'jsdom'
    ]);
  });

  it('elliptic comes in only through the crypto polyfill', () => {
    expect(dependentsOf('elliptic').map(nameOf)).toEqual([
      'browserify-sign',
      'create-ecdh'
    ]);
  });

  it('a semver 6 under 6.3.2 comes in only through build and test tools', () => {
    if (
      versionsOf('semver').some(
        (version) => version[0] === 6 && below(version, [6, 3, 2])
      )
    ) {
      expect(dependentsOf('semver', '6.').map(nameOf)).toEqual([
        '@babel/core',
        '@babel/helper-compilation-targets',
        'eslint-plugin-import',
        'eslint-plugin-react',
        'istanbul-lib-instrument',
        'node-exports-info'
      ]);
    }
  });
});
