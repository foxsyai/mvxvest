/**
 * @jest-environment node
 */
// Vite advisory GHSA-p4f5-76q4-ffq7 (critical, 16 Dec 2026): a dev server
// that listens on the network runs code anyone who can reach it sends,
// through module ids that begin `__vite-browser-external:` or
// `__vite-optional-peer-dep:`. Vite 8.0.0 to 8.1.6 is affected and 8.1.7 is
// the fix. The built sites are plain files that never run Vite, so no visitor
// was exposed. What was exposed is the machine running `pnpm start-devnet`,
// to anyone on its network.
//
// The lock held vite 8.1.4 (a devDependency, so `pnpm audit --prod` never
// listed it), and vite.config.ts had `server.host: true`, the MultiversX
// template's default, which listens on every interface. Expected once fixed:
// at least vite 8.1.7 in the lock, and a dev server that answers this machine
// only. `pnpm start-devnet --host` still opens it to the network for one
// session, when a test on a phone needs it.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const dapp = join(__dirname, '../..');
const lock = readFileSync(join(dapp, 'pnpm-lock.yaml'), 'utf8');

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

/**
 * The dev server's host as Vite itself resolves vite.config.ts, in a process
 * of its own since Vite is an ES module.
 */
const resolvedServerHosts = (): { server: unknown; preview: unknown } => {
  // plugin-basic-ssl writes its dev certificate under the cache folder: take
  // away what this run made, and keep a developer's own certificate.
  const made = [
    join(dapp, 'node_modules/.vite'),
    join(dapp, 'node_modules/.vite/basic-ssl')
  ].find((folder) => !existsSync(folder));
  const script = [
    "import { resolveConfig } from 'vite';",
    "const config = await resolveConfig({ logLevel: 'silent' }, 'serve');",
    'process.stdout.write(JSON.stringify({',
    '  server: config.server.host ?? null,',
    '  preview: config.preview.host ?? null',
    '}));'
  ].join('\n');
  try {
    const out = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', script],
      { cwd: dapp, encoding: 'utf8', timeout: 60_000 }
    );
    return JSON.parse(out);
  } finally {
    if (made) rmSync(made, { recursive: true, force: true });
  }
};

/** The advisory's ranges, each from its first version to its fix. */
const AFFECTED = [
  [
    [4, 0, 0],
    [6, 4, 6]
  ],
  [
    [7, 0, 0],
    [7, 3, 8]
  ],
  [
    [8, 0, 0],
    [8, 1, 7]
  ],
  [
    [8, 2, 0],
    [8, 2, 5]
  ],
  [
    [8, 3, 0],
    [8, 3, 7]
  ]
];

describe('Vite GHSA-p4f5-76q4-ffq7: the dev server', () => {
  it('runs on a vite the advisory does not name', () => {
    const versions = versionsOf('vite');
    expect(versions.length).toBeGreaterThan(0);
    const unpatched = versions
      .filter((version) =>
        AFFECTED.some(
          ([from, fix]) => atLeast(version, from) && !atLeast(version, fix)
        )
      )
      .map((version) => version.join('.'));
    expect(unpatched).toEqual([]);
  });

  it('answers this machine only, unless started with --host', () => {
    expect(resolvedServerHosts()).toEqual({
      server: 'localhost',
      preview: 'localhost'
    });
  }, 60_000);

  it('is opened to the network by no script of package.json', () => {
    const { scripts } = JSON.parse(
      readFileSync(join(dapp, 'package.json'), 'utf8')
    ) as { scripts: Record<string, string> };
    expect(
      Object.entries(scripts).filter(([, command]) =>
        /(^|\s)--host(\s|=|$)/.test(command)
      )
    ).toEqual([]);
  });
});
