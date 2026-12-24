// 24 Dec 2026: the audit that gates CI and deploy.sh passed over two high
// advisories of domutils 3 (GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr),
// because no fixed release fits the packages that bring it in. The site never
// runs them. @stencil/react-output-target, under sdk-dapp-ui, has four entries:
//
//  - runtime, the only one sdk-dapp-ui imports: React and @lit/react;
//  - ssr, for rendering on a server: html-react-parser, which brings
//    html-dom-parser, htmlparser2 and domutils;
//  - the code generator (`.`) and its wizard: ts-morph, which brings a
//    minimatch.
//
// Expected once fixed: overrides in pnpm-workspace.yaml take html-react-parser
// and ts-morph out from under it, nothing of either chain is locked and the
// audit passes over nothing. As mvxsafe did in its pull request 79.
//
// The last two tests hold before and after: they are why nothing breaks. If an
// update of sdk-dapp-ui or of the output target makes one fail, the overrides
// have to go before that update ships.

import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

const dapp = join(__dirname, '../..');
const lock = readFileSync(join(dapp, 'pnpm-lock.yaml'), 'utf8');
const workspace = readFileSync(join(dapp, 'pnpm-workspace.yaml'), 'utf8');

const UNUSED = [
  'html-react-parser',
  'html-dom-parser',
  'htmlparser2',
  'domutils',
  'ts-morph',
  '@ts-morph/common'
];

const ui = realpathSync(join(dapp, 'node_modules/@multiversx/sdk-dapp-ui'));
const target = realpathSync(join(ui, '../../@stencil/react-output-target'));

/** Every module a file imports, exports from or requires. */
const importsOf = (file: string): string[] =>
  [
    ...readFileSync(file, 'utf8').matchAll(
      /(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*["']([^"']+)["']/g
    )
  ].map((match) => match[1]);

/** The packages an entry reaches, through the files it imports beside it. */
const packagesReached = (entry: string): string[] => {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const name of importsOf(file)) {
      if (name.startsWith('.')) visit(join(dirname(file), name));
      else packages.add(name);
    }
  };
  visit(entry);
  return [...packages].sort();
};

const sourceFiles = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(?:[cm]?js|tsx?)$/.test(file))
    .map((file) => join(folder, file));

describe('the packages under the output target that the site never runs', () => {
  it.each(UNUSED)('%s is not locked and nothing asks for it', (name) => {
    const quoted = name.replace('/', '\\/');
    expect(
      lock.match(new RegExp(`^ +'?${quoted}(?:@[^:]*)?'?:.*$`, 'gm')) ?? []
    ).toEqual([]);
  });

  it('the audit passes over no advisory', () => {
    expect(workspace).not.toMatch(
      /^\s*(?:auditConfig|ignoreGhsas|ignoreCves):/m
    );
  });

  it('sdk-dapp-ui imports the runtime entry of the output target alone', () => {
    const entries = new Set(
      sourceFiles(join(ui, 'dist'))
        .flatMap(importsOf)
        .filter((name) => name.startsWith('@stencil/react-output-target'))
    );
    expect([...entries]).toEqual(['@stencil/react-output-target/runtime']);
  });

  it('the runtime entry reaches React and @lit/react alone', () => {
    const { exports } = JSON.parse(
      readFileSync(join(target, 'package.json'), 'utf8')
    ) as { exports: Record<string, { import: string; require: string }> };
    for (const file of [
      exports['./runtime'].import,
      exports['./runtime'].require
    ]) {
      expect(existsSync(join(target, file))).toBe(true);
      expect(packagesReached(join(target, file))).toEqual([
        '@lit/react',
        'react'
      ]);
    }
  });
});
