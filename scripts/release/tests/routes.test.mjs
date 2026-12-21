// A page the release does not list, in a folder named as a route of the app.
//
// With `try_files $uri $uri/ /index.html`, the sites' rule until 21 Dec 2026 and
// a server's until the new file is applied, a folder create/ with an index.html
// answers /create instead of the app, and v/5/index.html the page of vesting 5.
// The verifier asked for `/` and one deep route that is not even the app's, and
// said OK. Under that rule nginx redirects the bare name of a folder to the name
// with a slash, whatever the folder holds, so asking for the first part of every
// route finds such a page at any depth.
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ROUTES, verifyLive } from '../check.js';
import { NETWORKS } from '../manifest.js';
import { fakeWorld, fixtureManifest, newKey, signRelease } from './fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const owner = newKey();

/** The first parts of the app's routes, read from the app: /create, /v, ... */
const appRoutes = () => {
  const source = readFileSync(join(REPO, 'dapp/src/localConstants/routes/routeNames.enums.ts'), 'utf8');
  const paths = [...source.matchAll(/^\s*\w+ = '(\/[^']*)'/gm)].map((m) => m[1]);
  assert.ok(paths.length >= 9, `read only ${paths.length} routes`);
  return [...new Set(paths.map((path) => `/${path.split('/')[1]}`))];
};

const run = async (tamper) => {
  const manifest = fixtureManifest();
  const release = signRelease(manifest, [owner]);
  const { world, fetcher } = fakeWorld(manifest, release);
  tamper(world);
  const { report } = await verifyLive({ release, keys: [owner.publicKey], anchors: [], latest: async () => release, fetcher });
  return report;
};

/** What nginx answers for the bare name of a folder. */
const addFolder = (world, network, name) => {
  const from = `${NETWORKS[network].site}/${name}`;
  world.redirects[from] = { from, status: 301, location: `${from}/`, headers: { ...world.headers[network] } };
};

describe('a page under a route of the app', () => {
  it('has every route of the app among the routes asked for', () => {
    assert.deepEqual(appRoutes().filter((route) => !ROUTES.includes(route)), []);
  });

  it('passes when every route answers with the document (the control)', async () => {
    assert.equal((await run(() => {})).status, 0);
  });

  for (const route of appRoutes().filter((path) => path !== '/')) {
    it(`fails a folder that answers for ${route}`, async () => {
      const report = await run((world) => addFolder(world, 'mainnet', route.slice(1)));
      assert.equal(report.status, 1);
      const found = report.findings.filter((f) => f.kind === 'different' && f.code === 'route').map((f) => f.text);
      assert.equal(found.length, 1);
      assert.ok(found[0].startsWith(`mainnet ${route} answers 301`), found[0]);
    });
  }
});
