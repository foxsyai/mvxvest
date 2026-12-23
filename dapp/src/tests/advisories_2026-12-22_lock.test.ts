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
//    GHSA-67qx-9g9r-35qr, CPU and memory use on crafted documents. Fixed only
//    in 4.1.0, a new major that is an ES module alone and needs domhandler 6,
//    which htmlparser2 10 does not take. Its only way in is htmlparser2 under
//    html-dom-parser, under html-react-parser, which sdk-dapp-ui's React
//    output target needs for rendering on a server. An override of
//    html-react-parser to 6 would lock a fixed domutils, but forces a major
//    past the output target's declared ^5, for code the site never runs: both
//    builds of this branch have no module of htmlparser2, domutils or
//    html-dom-parser (checked on 23 Dec 2026).
//
// Expected once fixed: axios and es-toolkit raised by overrides in
// pnpm-workspace.yaml (axios also in package.json) and the audit told to pass
// over those two domutils advisories and nothing else, for as long as a
// domutils under 4.1.0 is locked.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dapp = join(__dirname, '../..');
const lock = readFileSync(join(dapp, 'pnpm-lock.yaml'), 'utf8');
const workspace = readFileSync(join(dapp, 'pnpm-workspace.yaml'), 'utf8');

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

/** The packages whose locked dependencies name `name`, from the snapshots. */
const dependentsOf = (name: string): string[] => {
  const snapshots = lock.slice(lock.indexOf('\nsnapshots:\n'));
  return snapshots
    .split(/\n(?=  \S)/)
    .filter((block) => new RegExp(`^      ${name}: `, 'm').test(block))
    .map((block) => block.trim().split(/\n/)[0].replace(/:$/, ''));
};

/** Every auditConfig setting of the workspace file, each with its lines. */
const auditConfigs = (): string[] =>
  [...workspace.matchAll(/^auditConfig:.*\n(?:(?: .*)?\n)*/gm)].map(
    (match) => match[0]
  );

/** The two domutils advisories and nothing else. */
const PASS_OVER = [
  'auditConfig:',
  '  ignoreGhsas:',
  '    - GHSA-42h4-gpjh-8xhf',
  '    - GHSA-67qx-9g9r-35qr',
  ''
].join('\n');

describe('advisories of 22 Dec 2026 in the locked dependencies', () => {
  it('axios is at least 1.21.0 (GHSA-6746-99mh-37fc)', () => {
    expect(unpatched('axios', [1, 21, 0])).toEqual([]);
  });

  it('es-toolkit is at least 1.53.1 (GHSA-mc5p-3gj7-h877)', () => {
    expect(unpatched('es-toolkit', [1, 53, 1])).toEqual([]);
  });

  it('the audit passes over the two domutils advisories alone and only while a domutils under 4.1.0 is locked', () => {
    const old = unpatched('domutils', [4, 1, 0]).length > 0;
    expect(auditConfigs()).toEqual(old ? [PASS_OVER] : []);
  });

  it('domutils comes in only through htmlparser2 under html-dom-parser, which the site never runs', () => {
    expect(dependentsOf('domutils').map((key) => key.split('@')[0])).toEqual([
      'htmlparser2'
    ]);
    expect(dependentsOf('htmlparser2').map((key) => key.split('@')[0])).toEqual(
      ['html-dom-parser']
    );
  });
});
